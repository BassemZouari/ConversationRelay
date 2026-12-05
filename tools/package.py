#!/usr/bin/env python3
"""Build a deterministic extension package from a Git revision."""

import argparse
import base64
import hashlib
import io
import json
import pathlib
import re
import subprocess
import tarfile
import tempfile
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
VERSION = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-(dev|rc)\.([1-9][0-9]*))?")


def version_fields(product_version):
    match = VERSION.fullmatch(product_version) if isinstance(product_version, str) else None
    if not match:
        raise ValueError("Expected X.Y.Z, X.Y.Z-dev.N or X.Y.Z-rc.N")
    core = [int(value) for value in match.groups()[:3]]
    channel, serial = match.groups()[3:]
    if any(value > 65535 for value in core) or serial and int(serial) > 32767:
        raise ValueError("Version exceeds the documented Chromium mapping range")
    suffix = 65535 if not channel else int(serial) + (32767 if channel == "rc" else 0)
    return ".".join(map(str, (*core, suffix))), channel or "stable"


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def manifest_extension_id(public_key):
    return sha256(base64.b64decode(public_key, validate=True))[:32].translate(
        str.maketrans("0123456789abcdef", "abcdefghijklmnop")
    )


def git(*args):
    return subprocess.check_output(["git", "-C", str(ROOT), *args])


def inventory(directory):
    files = sorted((p for p in directory.rglob("*") if p.is_file()),
                   key=lambda p: p.relative_to(directory).as_posix())
    return {p.relative_to(directory).as_posix(): sha256(p.read_bytes()) for p in files}


def aggregate(files):
    hashed = hashlib.sha256()
    for path, digest in sorted(files.items()):
        hashed.update(path.encode("utf-8") + b"\0" + bytes.fromhex(digest))
    return hashed.hexdigest()


def write_json(path, value):
    path.write_bytes((json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))


def archive_extension(path, extension, files):
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_STORED) as archive:
        for name in files:
            entry = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, (extension / name).read_bytes())


def build(revision, output, target):
    commit = git("rev-parse", "--verify", revision + "^{commit}").decode().strip()
    product_version = json.loads(git("show", f"{commit}:release.json"))["version"]
    browser_version, channel = version_fields(product_version)
    tree = git("rev-parse", f"{commit}:extension").decode().strip()
    output.mkdir(parents=True, exist_ok=True)
    destination = output / product_version / target
    destination.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".build-", dir=destination.parent) as temp:
        result = pathlib.Path(temp) / "result"
        extension = result / "extension"
        with tarfile.open(fileobj=io.BytesIO(git("archive", "--format=tar", tree))) as archive:
            if any(not (entry.isfile() or entry.isdir()) for entry in archive.getmembers()):
                raise ValueError("The extension source tree contains an unsupported archive entry")
            archive.extractall(extension, filter="data")
        manifest_path = extension / "manifest.json"
        manifest = json.loads(manifest_path.read_bytes())
        if {"key", "version", "version_name"} & manifest.keys():
            raise ValueError("Source manifest must leave identity and version to the packager")
        manifest.update(version=browser_version, version_name=product_version)
        extension_id = None
        if target == "development":
            identity = json.loads(git("show", f"{commit}:development-identity.json"))
            extension_id = manifest_extension_id(identity["manifestPublicKey"])
            if extension_id != identity["extensionId"]:
                raise ValueError("Development manifest key and recorded extension ID differ")
            manifest["key"] = identity["manifestPublicKey"]
        write_json(manifest_path, manifest)
        files = inventory(extension)
        zip_path = result / f"conversation-relay-{product_version}-{target}.zip"
        archive_extension(zip_path, extension, files)
        receipt = {
            "product": manifest["name"],
            "productVersion": product_version,
            "manifestVersion": browser_version,
            "channel": channel,
            "target": target,
            "extensionId": extension_id,
            "revision": commit,
            "extensionTree": tree,
            "files": len(files),
            "artifactSha256": aggregate(files),
            "archiveSha256": sha256(zip_path.read_bytes()),
            "sha256": files,
        }
        write_json(result / "BUILD.json", receipt)
        if destination.exists():
            if inventory(destination) != inventory(result):
                raise ValueError(f"{destination} already contains different bytes. Use another output root or a new release version.")
        else:
            result.rename(destination)
        return destination, receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rev", default="HEAD")
    parser.add_argument("--out", type=pathlib.Path, default=ROOT / "dist")
    parser.add_argument("--target", choices=("development", "managed"), default="managed")
    args = parser.parse_args()
    try:
        destination, receipt = build(args.rev, args.out.resolve(), args.target)
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Packaging failed: {error}\n")
    print(json.dumps({key: value for key, value in receipt.items() if key != "sha256"}))
    print(destination / "extension")


if __name__ == "__main__":
    main()

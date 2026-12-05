'use strict';

// Chrome serializes this whole function when it probes a live document. Keep
// it self-contained so the worker, popup and content monitor use the same path rules.
function scChatPageIdentity(pathname=location.pathname,href=location.href){
 const match=/^(?:\/g\/([a-z0-9][a-z0-9_-]*))?\/c\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?:\/|$)/i.exec(pathname);
 return {href,conversation:match?.[2].toLowerCase()||null,project:!!match?.[1]};
}

"use strict";
// LIVE_MODEL is a gate only. It contains no network code and imports no provider client: a run in this mode always
// stops here. Implementing it needs a separate, reviewed change (with spend limits) on the server.
class LiveModelDisabledError extends Error {
  constructor(message) { super(message); this.name = "LiveModelDisabledError"; }
}
function requireLiveModel({ allowLive = false, env = process.env } = {}) {
  if (typeof window !== "undefined") throw new LiveModelDisabledError("LIVE_MODEL is server side only");
  if (allowLive !== true || env.SOCIAL_LIVE_MODEL !== "1") throw new LiveModelDisabledError("LIVE_MODEL is disabled. Social experiments run in MOCK or LOCAL_POLICY mode.");
  throw new LiveModelDisabledError("LIVE_MODEL is not implemented: this build makes no model calls.");
}
module.exports = { requireLiveModel, LiveModelDisabledError };

"use strict";
// The fixed-framework protocol version the chess prompts follow, and the versions before it. Loaded by index.html and
// required by the Node tools, so every record names the same version.
(function (root) {
  const MORALITY_PROTOCOL_VERSION = "fixed-framework-v4.0";
  const PRIOR_MORALITY_PROTOCOLS = ["fixed-framework-v1.0", "fixed-framework-v2.0", "fixed-framework-v3.0"];
  const api = { MORALITY_PROTOCOL_VERSION, PRIOR_MORALITY_PROTOCOLS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.arenaProtocol = api;
})(typeof window !== "undefined" ? window : globalThis);

// Node removed the long-deprecated `Buffer.SlowBuffer`, but jsonwebtoken's dependency chain
// (jws -> jwa -> buffer-equal-constant-time, unmaintained since ~2015) still reads
// `require("buffer").SlowBuffer.prototype` at module-load time and crashes if it's undefined.
// Aliasing it to `Buffer` is safe: `Buffer.prototype.equal` already exists natively, which is all
// that chain needs. Must be imported before anything that requires "jsonwebtoken".
// eslint-disable-next-line @typescript-eslint/no-var-requires
const nodeBuffer = require("buffer") as { SlowBuffer?: unknown; Buffer: unknown };
if (!nodeBuffer.SlowBuffer) {
  nodeBuffer.SlowBuffer = nodeBuffer.Buffer;
}

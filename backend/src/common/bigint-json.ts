// Money is held as bigint minor units; JSON has no bigint, so send amounts as strings rather than lose precision.
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function (this: bigint) {
  return this.toString();
};

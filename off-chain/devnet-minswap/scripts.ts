// Independent Mesh parameter encoding for the upstream Minswap V2 blueprint.
// Plutus V2 wraps the id in a TxId constructor. V3 treats it as a bytestring.
import { applyCborEncoding, applyParamsToScript, mConStr0, mConStr1, resolveScriptHash, type Data } from "@meshsdk/core";

export type Blueprint = { validators: { title: string; compiledCode: string }[] };
export type Script = { hash: string; code: string; version: "V2" };
export function instantiate(blueprint: Blueprint, seed: { txHash: string; outputIndex: number }, stakeKey: string) {
  if (
    !/^[a-f0-9]{64}$/.test(seed.txHash) ||
    !Number.isSafeInteger(seed.outputIndex) ||
    seed.outputIndex < 0 ||
    !/^[a-f0-9]{56}$/.test(stakeKey)
  )
    throw Error("Expected a seed input and a stake key hash");
  const build = (title: string, params: Data[]): Script => {
    const script = blueprint.validators.find((v) => v.title === title);
    if (!script) throw Error("Missing validator " + title);
    const code = params.length ? applyParamsToScript(script.compiledCode, params, "Mesh") : applyCborEncoding(script.compiledCode);
    return { hash: resolveScriptHash(code, "V2"), code, version: "V2" };
  };
  const authen = build("authen_minting_policy.validate_authen", [mConStr0([mConStr0([seed.txHash]), seed.outputIndex])]);
  const pool = build("pool_validator.validate_pool", [authen.hash]);
  const poolBatching = build("pool_validator.validate_pool_batching", [authen.hash, mConStr1([pool.hash])]);
  const expiredOrderCancel = build("order_validator.validate_expired_order_cancel", []);
  const redeem = (s: Script) => mConStr0([mConStr1([s.hash])]);
  const order = build("order_validator.validate_order", [redeem(poolBatching), redeem(expiredOrderCancel)]);
  const poolAddress = mConStr0([mConStr1([pool.hash]), mConStr0([mConStr0([mConStr0([stakeKey])])])]);
  const factory = build("factory_validator.validate_factory", [authen.hash, poolAddress, redeem(poolBatching)]);
  return { authen, pool, poolBatching, expiredOrderCancel, order, factory };
}

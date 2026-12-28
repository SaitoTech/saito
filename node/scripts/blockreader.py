#!/usr/bin/env python3
"""
Dump a Saito .sai block file.

Format constants and field layouts are based on the supplied Saito Rust sources:
  block.rs       BLOCK_HEADER_SIZE = 389
  transaction.rs TRANSACTION_SIZE = 93
  slip.rs        SLIP_SIZE = 59

The supplied transaction.rs imports HOP_SIZE from hop.rs, which was not supplied.
HOP_SIZE=130 is used here; this value exactly accounts for the routing-path bytes
in the three sample .sai blocks used to validate this parser. Hop records are
therefore preserved and displayed as raw hex, not interpreted field-by-field.

Amounts are displayed in Nolan (the serialized integer unit); this script does
not apply any SAITO display-unit conversion.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import struct
import sys
from typing import Any

BLOCK_HEADER_SIZE = 389
TRANSACTION_SIZE = 93
SLIP_SIZE = 59
HOP_SIZE = 130  # validated against sample .sai files; see module docstring

TARGET_KEY = "uwi77TNTV6hX8PubZ18og18kdVsci82brUtn4KuzGHAo"

TX_TYPES = {
    0: "Normal",
    1: "Fee",
    2: "GoldenTicket",
    3: "ATR",
    4: "Vip",
    5: "SPV",
    6: "Issuance",
    7: "BlockStake",
    8: "Bound",
}
SLIP_TYPES = {
    0: "Normal",
    1: "ATR",
    2: "VipInput",
    3: "VipOutput",
    4: "MinerInput",
    5: "MinerOutput",
    6: "RouterInput",
    7: "RouterOutput",
    8: "BlockStake",
    9: "Bound",
    10: "P2SH",
}
HEADER_U64_FIELDS = [
    "graveyard", "treasury", "burnfee", "difficulty",
    "avg_total_fees_first", "avg_fee_per_byte",
    "avg_nolan_rebroadcast_per_block", "previous_block_unpaid",
    "avg_total_fees", "avg_total_fees_new", "avg_total_fees_atr",
    "avg_payout_routing", "avg_payout_mining", "avg_payout_treasury",
    "avg_payout_graveyard", "avg_payout_atr",
    "total_payout_routing", "total_payout_mining", "total_payout_treasury",
    "total_payout_graveyard", "total_payout_atr",
    "total_fees", "total_fees_new", "total_fees_atr",
    "fee_per_byte", "total_fees_cumulative",
]
B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


class DumpError(Exception):
    pass


def b58decode(s: str) -> bytes:
    n = 0
    for ch in s:
        try:
            digit = B58_ALPHABET.index(ch)
        except ValueError:
            raise DumpError(f"invalid Base58 character {ch!r} in public key")
        n = n * 58 + digit
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big") if n else b""
    pad = len(s) - len(s.lstrip("1"))
    return b"\0" * pad + raw


def b58encode(raw: bytes) -> str:
    zeros = len(raw) - len(raw.lstrip(b"\0"))
    n = int.from_bytes(raw, "big")
    out = ""
    while n:
        n, rem = divmod(n, 58)
        out = B58_ALPHABET[rem] + out
    return "1" * zeros + (out or ("" if zeros else "1"))


def need(data: bytes, start: int, size: int, what: str) -> bytes:
    end = start + size
    if start < 0 or end > len(data):
        raise DumpError(
            f"truncated {what}: need bytes [{start}:{end}], file has {len(data)} bytes"
        )
    return data[start:end]


def u32(data: bytes, offset: int, what: str) -> int:
    return struct.unpack(">I", need(data, offset, 4, what))[0]


def u64(data: bytes, offset: int, what: str) -> int:
    return struct.unpack(">Q", need(data, offset, 8, what))[0]


def timestamp_text(ms: int) -> str:
    try:
        return dt.datetime.fromtimestamp(ms / 1000, tz=dt.timezone.utc).isoformat()
    except (OverflowError, OSError, ValueError):
        return "out-of-range"


def parse_slip(raw: bytes, offset: int, section: str, index: int,
               target_bytes: bytes | None) -> dict[str, Any]:
    slip = need(raw, offset, SLIP_SIZE, f"{section} slip {index}")
    pub = slip[:33]
    amount = int.from_bytes(slip[33:41], "big")
    block_id = int.from_bytes(slip[41:49], "big")
    tx_ordinal = int.from_bytes(slip[49:57], "big")
    slip_index = slip[57]
    type_id = slip[58]
    if type_id not in SLIP_TYPES:
        raise DumpError(
            f"invalid slip type {type_id} in {section} slip {index} at offset {offset+58}"
        )
    return {
        "public_key_hex": pub.hex(),
        "public_key": b58encode(pub),
        "matches_key": target_bytes is not None and pub == target_bytes,
        "amount_nolan": amount,
        "slip_type_id": type_id,
        "slip_type": SLIP_TYPES[type_id],
        "block_id": block_id,
        "tx_ordinal": tx_ordinal,
        "slip_index": slip_index,
        "offset": offset,
    }


def parse_block(data: bytes, target_bytes: bytes | None, source: str) -> dict[str, Any]:
    if len(data) < BLOCK_HEADER_SIZE:
        raise DumpError(
            f"file is {len(data)} bytes; shorter than {BLOCK_HEADER_SIZE}-byte block header"
        )

    tx_count = u32(data, 0, "transaction count")
    if tx_count > 1_000_000:
        raise DumpError(f"implausible transaction count: {tx_count}")

    block = {
        "source": source,
        "file_size": len(data),
        "transaction_count": tx_count,
        "block_id": u64(data, 4, "block id"),
        "timestamp_ms": u64(data, 12, "block timestamp"),
        "timestamp_utc": timestamp_text(u64(data, 12, "block timestamp")),
        "previous_block_hash": data[20:52].hex(),
        "creator_hex": data[52:85].hex(),
        "creator": b58encode(data[52:85]),
        "merkle_root": data[85:117].hex(),
        "signature": data[117:181].hex(),
        "header_values": {},
        "transactions": [],
    }

    p = 181
    for name in HEADER_U64_FIELDS:
        block["header_values"][name] = u64(data, p, f"header field {name}")
        p += 8
    if p != BLOCK_HEADER_SIZE:
        raise DumpError(f"internal parser error: header ends at {p}, expected {BLOCK_HEADER_SIZE}")

    target_inputs = 0
    target_outputs = 0
    target_input_total = 0
    target_output_total = 0

    for tx_index in range(tx_count):
        tx_start = p
        if len(data) - p < TRANSACTION_SIZE:
            raise DumpError(
                f"transaction {tx_index}: only {len(data)-p} bytes remain; "
                f"need fixed prefix of {TRANSACTION_SIZE}"
            )

        input_count = u32(data, p, f"tx {tx_index} input count")
        output_count = u32(data, p + 4, f"tx {tx_index} output count")
        message_len = u32(data, p + 8, f"tx {tx_index} message length")
        path_count = u32(data, p + 12, f"tx {tx_index} path count")
        if input_count > 255 or output_count > 255:
            raise DumpError(
                f"transaction {tx_index}: input/output count exceeds Rust u8 limit "
                f"({input_count}/{output_count})"
            )
        if path_count > 100_000 or message_len > len(data):
            raise DumpError(
                f"transaction {tx_index}: implausible path/message length "
                f"({path_count}/{message_len})"
            )

        signature = data[p + 16:p + 80]
        tx_timestamp = u64(data, p + 80, f"tx {tx_index} timestamp")
        replacements = u32(data, p + 88, f"tx {tx_index} replacements")
        type_id = data[p + 92]
        if type_id not in TX_TYPES:
            raise DumpError(
                f"transaction {tx_index}: unknown transaction type {type_id} at offset {p+92}"
            )

        inputs_start = p + TRANSACTION_SIZE
        outputs_start = inputs_start + input_count * SLIP_SIZE
        message_start = outputs_start + output_count * SLIP_SIZE
        path_start = message_start + message_len
        tx_end = path_start + path_count * HOP_SIZE
        if tx_end > len(data):
            raise DumpError(
                f"transaction {tx_index}: calculated end {tx_end} exceeds file size {len(data)} "
                f"(inputs={input_count}, outputs={output_count}, message={message_len}, "
                f"path={path_count}, assumed_hop_size={HOP_SIZE})"
            )

        inputs = [
            parse_slip(data, inputs_start + i * SLIP_SIZE, "input", i, target_bytes)
            for i in range(input_count)
        ]
        outputs = [
            parse_slip(data, outputs_start + i * SLIP_SIZE, "output", i, target_bytes)
            for i in range(output_count)
        ]

        message = data[message_start:path_start]
        try:
            message_text = message.decode("utf-8")
            message_is_utf8 = True
        except UnicodeDecodeError:
            message_text = None
            message_is_utf8 = False

        hops = [
            data[path_start + i * HOP_SIZE:path_start + (i + 1) * HOP_SIZE].hex()
            for i in range(path_count)
        ]

        matched_inputs = [s for s in inputs if s["matches_key"]]
        matched_outputs = [s for s in outputs if s["matches_key"]]
        target_inputs += len(matched_inputs)
        target_outputs += len(matched_outputs)
        target_input_total += sum(s["amount_nolan"] for s in matched_inputs)
        target_output_total += sum(s["amount_nolan"] for s in matched_outputs)

        tx = {
            "index": tx_index,
            "offset": tx_start,
            "size": tx_end - tx_start,
            "type_id": type_id,
            "type": TX_TYPES[type_id],
            "timestamp_ms": tx_timestamp,
            "timestamp_utc": timestamp_text(tx_timestamp),
            "replacements": replacements,
            "signature": signature.hex(),
            "inputs": inputs,
            "outputs": outputs,
            "message_length": message_len,
            "message_utf8": message_is_utf8,
            "message_text": message_text,
            "message_hex": None if message_is_utf8 else message.hex(),
            "routing_path_count": path_count,
            "routing_hops_raw_hex": hops,
            "target_input_count": len(matched_inputs),
            "target_output_count": len(matched_outputs),
            "target_input_amount_nolan": sum(s["amount_nolan"] for s in matched_inputs),
            "target_output_amount_nolan": sum(s["amount_nolan"] for s in matched_outputs),
        }
        block["transactions"].append(tx)
        p = tx_end

    block["parsed_end_offset"] = p
    block["trailing_bytes"] = len(data) - p
    block["target_summary"] = {
        "public_key": TARGET_KEY if target_bytes is not None else None,
        "matching_input_slips": target_inputs,
        "matching_output_slips": target_outputs,
        "matching_input_amount_nolan": target_input_total,
        "matching_output_amount_nolan": target_output_total,
        "transactions_with_matching_inputs": [
            tx["index"] for tx in block["transactions"] if tx["target_input_count"]
        ],
        "transactions_with_matching_outputs": [
            tx["index"] for tx in block["transactions"] if tx["target_output_count"]
        ],
    }
    return block


def fmt_slip(s: dict[str, Any]) -> str:
    marker = "  <== MATCH" if s["matches_key"] else ""
    return (
        f"      {s['public_key']}  amount={s['amount_nolan']} Nolan"
        f"  type={s['slip_type']}  location={s['block_id']}-{s['tx_ordinal']}-{s['slip_index']}"
        f"{marker}"
    )


def print_text(block: dict[str, Any], show_message: bool = True) -> None:
    print(f"FILE: {block['source']}")
    print(f"SIZE: {block['file_size']} bytes")
    print(f"BLOCK: {block['block_id']}  timestamp={block['timestamp_utc']}  txs={block['transaction_count']}")
    print(f"CREATOR: {block['creator']}")
    print(f"PREVIOUS HASH: {block['previous_block_hash']}")
    print(f"MERKLE ROOT: {block['merkle_root']}")
    print("\nBLOCK HEADER VALUES:")
    for k, v in block["header_values"].items():
        print(f"  {k}: {v}")

    for tx in block["transactions"]:
        print("\n" + "=" * 78)
        print(
            f"TX #{tx['index']}  type={tx['type']}  timestamp={tx['timestamp_utc']}  "
            f"size={tx['size']} bytes"
        )
        print(f"  signature: {tx['signature']}")
        print(f"  replacements: {tx['replacements']}")
        print(f"  INPUTS ({len(tx['inputs'])}):")
        for slip in tx["inputs"]:
            print(fmt_slip(slip))
        print(f"  OUTPUTS ({len(tx['outputs'])}):")
        for slip in tx["outputs"]:
            print(fmt_slip(slip))
        print(f"  MESSAGE ({tx['message_length']} bytes):")
        if show_message:
            if tx["message_utf8"]:
                print("    " + repr(tx["message_text"]))
            else:
                print("    non-UTF-8: " + (tx["message_hex"] or ""))
        else:
            print("    [suppressed]")
        print(f"  ROUTING PATH: {tx['routing_path_count']} hop(s), {HOP_SIZE} bytes each")
        for i, hop in enumerate(tx["routing_hops_raw_hex"]):
            print(f"    hop[{i}]: {hop}")

    s = block["target_summary"]
    print("\n" + "=" * 78)
    print(f"TARGET KEY SUMMARY: {s['public_key']}")
    print(f"  matching input slips:  {s['matching_input_slips']}")
    print(f"  matching output slips: {s['matching_output_slips']}")
    print(f"  input amount:  {s['matching_input_amount_nolan']} Nolan")
    print(f"  output amount: {s['matching_output_amount_nolan']} Nolan")
    print(f"  txs with matching inputs:  {s['transactions_with_matching_inputs']}")
    print(f"  txs with matching outputs: {s['transactions_with_matching_outputs']}")
    print(f"\nEND OFFSET: {block['parsed_end_offset']} / {block['file_size']}")
    if block["trailing_bytes"]:
        print(f"WARNING: {block['trailing_bytes']} unparsed trailing byte(s)")


def main() -> int:
    ap = argparse.ArgumentParser(
        description="Decode a Saito .sai block file and identify transactions spending/crediting a public key."
    )
    ap.add_argument("files", nargs="+", help="one or more .sai block files")
    ap.add_argument(
        "--key", default=TARGET_KEY,
        help=f"Base58 public key to highlight (default: {TARGET_KEY})"
    )
    ap.add_argument("--json", action="store_true", help="emit JSON instead of human-readable output")
    ap.add_argument("--no-message", action="store_true", help="suppress decoded message text in text output")
    ap.add_argument("--strict-eof", action="store_true", help="fail if bytes remain after the declared transactions")
    args = ap.parse_args()

    try:
        target_bytes = b58decode(args.key) if args.key else None
        if target_bytes is not None and len(target_bytes) != 33:
            raise DumpError(f"public key decoded to {len(target_bytes)} bytes, expected 33")
    except DumpError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 2

    all_blocks = []
    failed = False
    for path in args.files:
        try:
            with open(path, "rb") as f:
                raw = f.read()
            block = parse_block(raw, target_bytes, path)
            if args.strict_eof and block["trailing_bytes"]:
                raise DumpError(f"{block['trailing_bytes']} trailing byte(s) after last transaction")
            all_blocks.append(block)
            if not args.json:
                print_text(block, show_message=not args.no_message)
        except (OSError, DumpError) as e:
            failed = True
            print(f"ERROR: {path}: {e}", file=sys.stderr)

    if args.json:
        print(json.dumps(all_blocks, indent=2, ensure_ascii=False))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())

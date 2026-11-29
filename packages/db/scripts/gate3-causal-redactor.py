"""Disposable fictional probe fixture. Never configure for nonlocal input."""

import argparse
import hashlib
import json
import pathlib
import sys


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--manifest-sha256", required=True)
    parser.add_argument("--report", required=True)
    parser.add_argument("--report-sha256", required=True)
    parser.add_argument("--context-model", required=True)
    parser.add_argument("--casing-model", required=True)
    args = parser.parse_args()
    fixture = pathlib.Path(__file__).resolve()
    digest = hashlib.sha256(fixture.read_bytes()).hexdigest()
    if any(pathlib.Path(path).resolve() != fixture for path in (
        args.manifest, args.report, args.context_model, args.casing_model
    )) or args.manifest_sha256 != digest or args.report_sha256 != digest:
        raise ValueError("Fictional redactor fixture identity changed")
    source = json.load(sys.stdin)
    if set(source) != {"text"} or not isinstance(source["text"], str) \
            or not source["text"].strip():
        raise ValueError("Fictional redactor input is invalid")
    json.dump({
        "protocol": "gate1-redaction-v1",
        "policyDigest": "a" * 64,
        "qualificationDigest": digest,
        "redactedText": "Fictional redacted answer about a meal.",
    }, sys.stdout, separators=(",", ":"))


if __name__ == "__main__":
    main()

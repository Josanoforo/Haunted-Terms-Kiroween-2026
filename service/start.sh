set -eu
# Mode is chosen only by HT_SPEND_AUTHORIZED and HT_PRIVATE_DOSSIER:
#   HT_SPEND_AUTHORIZED unset or "false", HT_PRIVATE_DOSSIER unset or "false"
#                         = local-only (no engine, no key, no ledger, no data directory);
#   HT_SPEND_AUTHORIZED="false", HT_PRIVATE_DOSSIER="true"
#                         = private dossier (storage engine only: no key, no ledger, no model, no provider);
#   HT_SPEND_AUTHORIZED="true" (HT_PRIVATE_DOSSIER unset or "false")
#                         = connected.
case "${HT_PRIVATE_DOSSIER:-false}" in
  true|false) ;;
  *)
    echo 'REFUSING TO START: HT_PRIVATE_DOSSIER must be "true" or "false".' >&2
    exit 1
    ;;
esac
case "${HT_SPEND_AUTHORIZED:-false}" in
  false)
    case "${HT_PRIVATE_DOSSIER:-false}" in
      false)
        exec node gateway.mjs --local-only
        ;;
      true)
        : "${PUBLIC_ORIGIN:?}"
        # Persistent data only: /data must be a writable, mounted volume. Nothing is created in a ledger
        # location and no provider setting is passed on.
        mkdir -p -m 700 /data/review-data /data/owners
        if [ ! -w /data/review-data ] || [ ! -w /data/owners ]; then
          echo 'REFUSING TO START: /data is not writable.' >&2
          exit 1
        fi
        unset ANTHROPIC_API_KEY HT_SPEND_CEILING_USD HT_LEDGER_PATH HT_RAW_DIR
        HT_PRIVATE_DATA_DIR=/data/review-data node backend/private-dossier.mjs &
        engine=$!
        node gateway.mjs --private-dossier &
        gateway=$!
        trap 'kill "$engine" "$gateway" 2>/dev/null || true' EXIT INT TERM
        while kill -0 "$engine" && kill -0 "$gateway"; do sleep 2; done
        exit 1
        ;;
    esac
    ;;
  true)
    if [ "${HT_PRIVATE_DOSSIER:-false}" = "true" ]; then
      echo 'REFUSING TO START: HT_PRIVATE_DOSSIER=true requires HT_SPEND_AUTHORIZED=false.' >&2
      exit 1
    fi
    : "${ANTHROPIC_API_KEY:?}" "${PUBLIC_ORIGIN:?}" "${HT_SPEND_CEILING_USD:?}"
    # Read-only validation: refuses a missing or malformed ledger, a ceiling
    # that is not a finite number in (0, 25], or an unusable data directory.
    # It never creates, repairs or writes the ledger.
    node preflight.mjs
    mkdir -p -m 700 /data/review-data
    node backend/server.mjs &
    engine=$!
    node gateway.mjs &
    gateway=$!
    trap 'kill "$engine" "$gateway" 2>/dev/null || true' EXIT INT TERM
    while kill -0 "$engine" && kill -0 "$gateway"; do sleep 2; done
    exit 1
    ;;
  *)
    echo 'REFUSING TO START: HT_SPEND_AUTHORIZED must be "true" or "false".' >&2
    exit 1
    ;;
esac

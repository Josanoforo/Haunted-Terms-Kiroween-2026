# Haunted Terms

Haunted Terms reads a contract and lets you follow each supported finding back to the original passage. Try the [judges demo](https://haunted-terms.35-239-95-94.sslip.io/).

## Run locally

From this repository, with Docker running:

    docker build -t haunted-terms .
    docker run --rm -p 127.0.0.1:8080:8080 haunted-terms

Open http://localhost:8080, select **Try your contract**, then **Open contract file** or **Add pasted text**. Import a TXT or selectable-text PDF and choose **Run local read**. Expand a topic, open a passage in the original, and return to the finding. This default mode processes the contract in your browser and needs no API key or billing setup.

For a smoke test, paste “The renter must pay the invoice within ten days.” Open the Payments topic and verify the highlighted sentence matches the original.

## Source and checks

The landing page is in `landing/`, the Preact reader in `src/`, the gateway in `service/`, and the optional review engine in `backend/`. The Docker build shares the landing fonts with the reader. With Node 24, run `npm ci --ignore-scripts`, `npm run typecheck` and `npm test` to run the focused synthetic reader regressions.

Kiro CLI developed the reader and gateway through scoped assignments and regression checks. The release specifications and project steering are under `.kiro/`. The hosted demo additionally supports explicit private saving and optional assisted review. Those modes require operator-managed server configuration and persistent storage. Supply any provider credentials privately at runtime.

The repository includes the MIT license and the bundled font licenses.

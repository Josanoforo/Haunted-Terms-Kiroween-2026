# Haunted Terms

Haunted Terms reads a contract and lets you follow each supported finding back to the original passage. Try the [judges demo](https://haunted-terms.35-239-95-94.sslip.io/).

## Run locally

From this repository, with Docker running:

    docker build -t haunted-terms .
    docker run --rm -p 127.0.0.1:8080:8080 haunted-terms

Open http://localhost:8080, select **Try your contract**, then **Open contract file** or **Add pasted text**. Import a TXT or selectable-text PDF and choose **Run local read**. Expand a topic, open a passage in the original, and return to the finding. This default mode processes the contract in your browser and needs no API key or billing setup.

For a smoke test, paste “The renter must pay the invoice within ten days.” Open the Payments topic and verify the highlighted sentence matches the original.

## House tour

With the container running, the [house tour](http://localhost:8080/house-tour.html) walks through three doors, lights a lantern to show one quoted line from a fictional sample clause, and shows what that clause leaves open. It uses published sample text only, reads nothing of yours and sends nothing. The Try your contract link on the landing page and in the tour opens the reader.

## Source and checks

The landing page is in `landing/`, the Preact reader in `src/`, the gateway in `service/`, and the optional review engine in `backend/`. The Docker build shares the landing fonts with the reader. With Node 24, run `npm ci --ignore-scripts`, `npm run typecheck` and `npm test` to run the focused synthetic reader regressions.

Kiro CLI developed the reader and gateway through scoped assignments and regression checks. The release specifications and project steering are under `.kiro/`. The hosted demo additionally supports explicit private saving and optional assisted review. Those modes require operator-managed server configuration and persistent storage. Supply any provider credentials privately at runtime.

The repository includes the MIT license and the bundled font licenses.

## Five-wave reader workflow

The reader starts with a local analysis in your browser. Wave 1 turns import and results into a house scene with one door per topic. Wave 2 remembers which passages you opened in each room. Wave 3 adds a **Read the exception** reveal where the sources tie a rule or fee to an exception in explicit words. Wave 4 adds **Bring a guide**, an optional consent step: the guide receives the selected sources only after you press **Send selected sources for AI review**, and the invitation lists which sources are and are not sent. Wave 5 adds **Open questions**, a dark room that shows the sources examined, a concrete question, the literal passage with open-in-original and return, and a copy action. Its automatic check raises a question only when a fee is charged and no included source gives an amount, rate, schedule or formula. Then it says "We didn’t find an explicit answer in these sources." and does not claim exhaustive absence. A question you write yourself is marked Not checked. A source with no extractable text, or a review that did not finish, is reported as such.
## Hosted demo

The landing page and reader share a Sound on/off preference. Selecting an action plays a wooden tap, opening a topic plays a hinge, and closing it or returning plays a paper rustle. Muting the interface also works across both reader modes.

The hosted assisted reader opts into `claude-haiku-5-5` with `HT_ANALYSIS_MODEL` and sets `HT_MAX_OUTPUT_TOKENS=32768`. Its USD 25 cumulative cap is enforced by one writer using a persistent spend ledger. A review can report partial results. Local reading runs without model credit.

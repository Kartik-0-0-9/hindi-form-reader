# Hindi Form Reader (हिंदी फॉर्म रीडर)

A free form reader for people with low vision or who find reading hard. You photograph a Hindi or English form; the app reads it out word for word and says, in simple Hindi, what each field asks for.

- No AI service, no server, no account. Everything runs in the phone's browser.
- Text recognition: tesseract.js 5.1.1 with Hindi and English data (Apache License 2.0). Speech: the phone's own text-to-speech.
- Explanations of 63 common form fields are written in advance in `glossary.js`. A line with no stored explanation says so.
- The photo is never uploaded or saved. "Remove photo" clears it.

## Put it online for free with GitHub Pages

1. Make a free account at github.com.
2. Create a new public repository, for example `hindi-form-reader`.
3. Upload everything inside this folder (index.html, the .js files, the vendor folder and the rest), keeping the folder structure. Drag and drop works on the repository page ("Add file" > "Upload files").
4. In the repository, open Settings > Pages. Under "Build and deployment", choose "Deploy from a branch", pick `main` and `/ (root)`, and save.
5. After a minute or two the app is at `https://YOUR-USERNAME.github.io/hindi-form-reader/`.

Open that link in Chrome on an Android phone. Chrome's menu offers "Add to Home screen" or "Install app". After the first form is read, the app works without internet.

Any other static host works too. The app only needs the files served over https.

## When you change a file

Change the `CACHE` name at the top of `sw.js` (for example `form-saathi-v4`). Otherwise phones that already opened the app keep the old copy.

## Load size

About 8.4 MB on first use: one engine file of 3.9 MB (the phone gets the version it supports), English data 2.9 MB, Hindi data 1.4 MB, and small app files. The folder holds two engine versions, so it is about 12 MB on disk.

## Safety rules built in

- "Read exactly" and "Explain" are separate modes. Explain always shows the exact words first.
- Words the reader is less than 70% sure of are shown in yellow with a question mark. Numbers below 85% are marked too, and are spoken as "unclear number", never as digits.
- Every number is read twice (Hindi+English and English only), and unsure numbers a third time, enlarged, digits only. If the readings disagree, the number is marked unclear.
- Pages that look medical (prescriptions, test reports, medicine labels) are not read.
- If many words on a page are unsure, a warning asks for a clearer photo.
- It never fills in or submits anything.

## Known limits

- Handwriting, stamps and "one box per digit" number fields read badly.
- Blurry, far-away or shadowed photos read badly. The app warns, but cannot fix them.
- The Hindi explanations were written without review by a fluent speaker who works with these offices. Please have them reviewed before real use.
- The medical check is a word list. It can miss a medical page or stop a normal one.
- Hindi and English only for now. Tesseract has data for other Indian languages, which has not been tested.

## Files

- `index.html`: the page. `app.js`: buttons, reading, speech. `ocrcore.js`: combines the reading passes and marks unsure words. `prep.js`: photo clean-up. `glossary.js`: field explanations and the medical word list. `sw.js`: offline support. `vendor/`: the text recognition engine and language data. `NOTICE.txt`: licences.

## Acknowledgement

The code was written with Claude, Anthropic's AI model.

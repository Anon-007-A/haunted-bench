# Fonts

Both fonts are served from these files. Nothing is loaded from a font service or any other remote host.

Both are licensed under the **SIL Open Font License, Version 1.1**. Each licence is kept beside its fonts, as the
licence requires. The files are used exactly as published, unmodified.

| File | Font | Version | Source | SHA-256 |
| --- | --- | --- | --- | --- |
| `CourierPrime-Regular.ttf` | Courier Prime Regular | 3.018 | https://github.com/quoteunquoteapps/CourierPrime (`fonts/ttf/`, commit `7fd585a2dd4c1612c79b3308e300923d1c13df93`) | `72f793376f8e2841656bf21d77a5de010f2929bd6956a22ee848ad0c7eb978af` |
| `CourierPrime-Bold.ttf` | Courier Prime Bold | 3.018 | as above | `ff1f38786c849d1c41fa8e447960abdb2bd75fdfb0cfcdeb524fad65a5af3638` |
| `IBMPlexMono-Regular-Latin1.woff2` | IBM Plex Mono Regular, IBM's Latin-1 subset | 2.327 | https://github.com/IBM/plex (`packages/plex-mono/fonts/split/woff2/`, commit `ba3013d72a8419a22c758cc51c44e04ac7ea565b`) | `e8993d946649b9d01abb1ed06d574b19d8ea3e66b5c3948602db335c44c18e56` |
| `IBMPlexMono-Bold-Latin1.woff2` | IBM Plex Mono Bold, IBM's Latin-1 subset | 2.327 | as above | `e256c6e8225a8792d0274ac83ead8d668b3c0668f9bd8d36a57a56594ef777e5` |

Licences:

- `LICENSE-CourierPrime-OFL.txt`: Copyright 2015 The Courier Prime Project Authors. SIL OFL 1.1.
- `LICENSE-IBMPlexMono-OFL.txt`: Copyright 2017 IBM Corp., with Reserved Font Name "Plex". SIL OFL 1.1. Because "Plex"
  is a reserved name, these files must not be modified (for example re-subset) and still be called Plex; IBM's own
  published subsets are used here for that reason.

Courier Prime is published upstream only as TrueType, so it is served as `.ttf` (every current browser supports it).

Where they are used (see `src/styles/typography.css`): Courier Prime for documents, headings and body text; IBM Plex
Mono for technical information (event feeds, evidence, data tables, inputs and the developer tools).

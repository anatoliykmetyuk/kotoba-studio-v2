Dictionary notices

Kotoba Studio uses Japanese-English JMdict data via Ichiran. Dictionary
copyright belongs to James William Breen and the Electronic Dictionary
Research and Development Group (EDRDG). The dictionary data is licensed under
Creative Commons Attribution-ShareAlike 4.0 International. The application
stores selected glosses as Meaning records with their dictionary source IDs.
Ichiran adds upstream errata and conjugation analysis. This acknowledgement
does not imply endorsement of Kotoba Studio.

Local copies retrieved on 2026-09-27:
- EDRDG-license.html: https://www.edrdg.org/edrdg/licence.html
- JMdict-documentation.html: https://www.edrdg.org/jmdict/j_jmdict.html
- CC-BY-SA-4.0.txt: https://creativecommons.org/licenses/by-sa/4.0/legalcode.txt

Current documentation:
https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project

The reference snapshot is Ichiran ichiran-260118. See
services/ichiran/README.md for upstream sources and dictionary updates.

Kotoba Studio also uses KANJIDIC2 to display English meanings of individual
kanji. Copyright James William Breen and the Electronic Dictionary Research
and Development Group (EDRDG). The bundled JSON extract retains the original
characters and their English glosses, joined in source order. It is distributed
under Creative Commons Attribution-ShareAlike 4.0 International.

Source: https://www.edrdg.org/kanjidic/kanjidic2.xml.gz
Database version: 2026-334 (2026-11-30)
Archive SHA-256: f6fedeb29c5dee8897ad6ede300dcb3bdc8959ee3893486e9eb1de5c25e525a6
Documentation: KANJIDIC2-documentation.html, retrieved from
https://www.edrdg.org/pub/Nihongo/kanjidic2_ov.html

To regenerate web/src/kanji-meanings.json from the downloaded archive, run
python3 scripts/extract_kanji_meanings.py path/to/kanjidic2.xml.gz

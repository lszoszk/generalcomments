#!/usr/bin/env python3
"""Prerender one static HTML page per UNHRDB document (optionally a Markdown twin).

The app is a single page: every document lives behind JavaScript and a
canonical link that points to the home page, so search engines index one page
and AI crawlers (which do not run JavaScript) see none of the 323,065
paragraphs. This script writes, for every document,

    <out>/d/<docId>/index.html   full text with ¶ anchors (#p12), footnotes,
                                 headings, metadata, JSON-LD, cites / cited by
    <out>/d/<docId>.md           (with --markdown) the same text as Markdown

plus <out>/d/index.html (the collection index that links them all),
<out>/country/<state>/index.html (the decisions concerning one State;
country/index.html lists the States) and <out>/sitemap-docs.xml. Pages are
plain HTML with one shared stylesheet and no JavaScript; each links to the
paragraph in the app.

A General Comment with an official Spanish text (docs/corpus.es.json) also gets
<out>/es/d/<docId>/index.html: the same page in Spanish, paragraphs without a
Spanish text left in English (lang="en"), and hreflang links both ways.

    python3 build_static_pages.py --out /tmp/unhrdb-static            # all
    python3 build_static_pages.py --out /tmp/x --doc a-hrc-58-58 --doc ccpr-c-gc-36
"""
from __future__ import annotations

import argparse
import glob
import gzip
import html
import json
import re
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent
DOCS = ROOT / "docs"
SITE = "https://lszoszk.github.io/generalcomments/"
DOI = "https://doi.org/10.5281/zenodo.10495719"
MARKER = re.compile(r"\[\[fn:(\d+)\]\]")

COLLECTION = {
    "gc": ("General Comments and Recommendations", "General Comment or Recommendation of a UN treaty body: the committee's authoritative interpretation of its treaty."),
    "jur": ("Treaty-body jurisprudence", "Decision of a UN treaty body on an individual communication: the treaty applied to one case."),
    "sp": ("Special Procedures reports", "Thematic report of a UN Special Procedures mandate: the independent expert opinion of a mandate-holder (soft law)."),
}


# Committee, its name in Spanish, the treaty it interprets (for titles and descriptions)
COMMITTEE = {
    "CCPR": ("Human Rights Committee", "Comité de Derechos Humanos", "ICCPR"),
    "CESCR": ("Committee on Economic, Social and Cultural Rights", "Comité de Derechos Económicos, Sociales y Culturales", "ICESCR"),
    "CEDAW": ("Committee on the Elimination of Discrimination against Women", "Comité para la Eliminación de la Discriminación contra la Mujer", "CEDAW"),
    "CERD": ("Committee on the Elimination of Racial Discrimination", "Comité para la Eliminación de la Discriminación Racial", "ICERD"),
    "CAT": ("Committee against Torture", "Comité contra la Tortura", "CAT"),
    "CAT-OP": ("Subcommittee on Prevention of Torture", "Subcomité para la Prevención de la Tortura", "OPCAT"),
    "CRC": ("Committee on the Rights of the Child", "Comité de los Derechos del Niño", "CRC"),
    "CRPD": ("Committee on the Rights of Persons with Disabilities", "Comité sobre los Derechos de las Personas con Discapacidad", "CRPD"),
    "CMW": ("Committee on Migrant Workers", "Comité de Trabajadores Migratorios", "ICRMW"),
    "CED": ("Committee on Enforced Disappearances", "Comité contra la Desaparición Forzada", "ICPPED"),
}

# General comments whose name in documents.json is not in the usual form, is misspelt or too long for a title
GC_TITLE = {
    "a-53-44": "General Comment No. 1 on the implementation of article 3 in the context of article 22 (CAT)",
    "cat-c-gc-4": "General Comment No. 4 on the implementation of article 3 in the context of article 22 (CAT)",
    "cat-op-gc-1": "General Comment No. 1 on places of deprivation of liberty (OPCAT art. 4)",
    "ccpr-c-21-rev-1-add-6": "General Comment No. 24 on reservations to the Covenant and its Optional Protocols (ICCPR)",
    "ccpr-c-21-rev-1-add-7": "General Comment No. 25: Participation in public affairs, voting rights and equal access to public service (ICCPR art. 25)",
    "ccpr-c-21-rev-1-add-8-rev-1": "General Comment No. 26 on the continuity of obligations (ICCPR)",
    "ccpr-c-21-rev-1-add-12": "General Comment No. 30: Reporting obligations of States parties (ICCPR art. 40)",
    "ccpr-c-21-rev-1-add-13": "General Comment No. 31: The nature of the general legal obligation imposed on States parties (ICCPR art. 2)",
    "ccpr-c-gc-33": "General Comment No. 33: Obligations of States parties under the Optional Protocol (ICCPR)",
    "ccpr-c-gc-35": "General Comment No. 35: Liberty and security of person (ICCPR art. 9)",
    "annotated-cedaw-gr10-tenth-anniversary": "General Recommendation No. 10: Tenth anniversary of the adoption of the Convention (CEDAW)",
    "annotated-cedaw-gr15-aids": "General Recommendation No. 15: Avoidance of discrimination against women in national strategies for the prevention and control of AIDS (CEDAW)",
    "annotated-cedaw-gr17-measurement": "General Recommendation No. 17: Measurement and quantification of the unremunerated domestic activities of women (CEDAW)",
    "a-59-38": "General Recommendation No. 25: Temporary special measures (CEDAW art. 4)",
    "cedaw-c-gc-28": "General Recommendation No. 28 on the core obligations of States parties (CEDAW art. 2)",
    "cedaw-c-gc-29": "General Recommendation No. 29 on the economic consequences of marriage, family relations and their dissolution (CEDAW art. 16)",
    "cedaw-c-gc-30-add-1": "General Recommendation No. 30, Addendum: Women, peace and security (CEDAW)",
    "cedaw-c-gc-37": "General Recommendation No. 37 on gender-related dimensions of disaster risk reduction in the context of climate change (CEDAW)",
    "cedaw-c-gc-40": "General Recommendation No. 40 on equal and inclusive representation of women in decision-making systems (CEDAW)",
    "cedaw-c-gc-41": "General Recommendation No. 41 on dismantling gender stereotypes, prejudices and stigma (CEDAW)",
    "cedaw-c-gc-31-rev-1-crc-c-gc-18-rev-1": "Joint General Recommendation No. 31 (CEDAW) and General Comment No. 18 (CRC) on harmful practices",
    "a-45-18": "General Recommendation No. 8 on the interpretation and application of article 1, paragraphs 1 and 4 (ICERD)",
    "annotated-cerd-gr12-successorstates": "General Recommendation No. 12 on successor States (ICERD)",
    "annotated-cerd-gr14-non-discrimination": "General Recommendation No. 14 on article 1, paragraph 1, of the Convention (ICERD)",
    "annotated-cerd-gr28-followup-conference": "General Recommendation No. 28 on the follow-up to the World Conference against Racism (ICERD)",
    "a-60-18": "General Recommendation No. 31 on the prevention of racial discrimination in the criminal justice system (ICERD)",
    "cerd-c-gc-32": "General Recommendation No. 32: The meaning and scope of special measures (ICERD)",
    "cerd-c-gc-40": "General Recommendation No. 40 on reparatory justice for colonialism, the transatlantic trafficking in enslaved Africans and chattel slavery (ICERD)",
    "cmw-c-gc-5": "General Comment No. 5 on migrants’ rights to liberty and freedom from arbitrary detention (ICRMW)",
    "cmw-c-gc-6": "General Comment No. 6 on the convergent protection of migrant workers and the Global Compact for Migration (ICRMW)",
    "cmw-c-gc-7-cerd-c-gc-38": "Joint General Comment No. 7 (CMW) and General Recommendation No. 38 (CERD): General guidelines on xenophobia towards migrants",
    "cmw-c-gc-8-cerd-c-gc-39": "Joint General Comment No. 8 (CMW) and General Recommendation No. 39 (CERD): Thematic guidelines on xenophobia towards migrants",
    "crc-c-gc-22-cmw-c-gc-3": "Joint General Comment No. 22 (CRC) and No. 3 (CMW) on the human rights of children in international migration: General principles",
    "crc-c-gc-23-cmw-c-gc-4": "Joint General Comment No. 23 (CRC) and No. 4 (CMW) on the human rights of children in international migration: State obligations",
    "crc-gc-2001-1": "General Comment No. 1: The aims of education (CRC art. 29)",
    "crc-gc-2002-2": "General Comment No. 2: The role of independent national human rights institutions (CRC)",
    "crc-gc-2003-3": "General Comment No. 3: HIV/AIDS and the rights of the child (CRC)",
    "crc-gc-2003-4": "General Comment No. 4: Adolescent health and development (CRC)",
    "crc-gc-2003-5": "General Comment No. 5: General measures of implementation of the Convention (CRC)",
    "crc-gc-2005-6": "General Comment No. 6: Treatment of unaccompanied and separated children outside their country of origin (CRC)",
    "crc-c-gc-8": "General Comment No. 8: The right of the child to protection from corporal punishment (CRC)",
    "crpd-c-gc-7": "General Comment No. 7 on the participation of persons with disabilities through their representative organizations (CRPD)",
    "crpd-c-gc-9": "General Comment No. 9 on the obligations of States Parties in situations of risk (CRPD art. 11)",
    "crpd-c-gc-10": "General Comment No. 10: Addressing the impacts of situations of risk (CRPD art. 11)",
    "crpd-c-gc-11": "General Comment No. 11 on the participation of persons with disabilities in political and public life (CRPD art. 29)",
    "e-c-12-1998-25": "General Comment No. 10: The role of national human rights institutions (ICESCR)",
    "e-c-12-2000-4": "General Comment No. 14: The right to the highest attainable standard of health (ICESCR art. 12)",
    "e-c-12-2002-11": "General Comment No. 15: The right to water (ICESCR arts. 11 and 12)",
    "e-c-12-gc-17": "General Comment No. 17: The right of authors to the protection of their moral and material interests (ICESCR art. 15)",
    "e-c-12-gc-18": "General Comment No. 18: The right to work (ICESCR art. 6)",
    "e-c-12-gc-24": "General Comment No. 24 on State obligations in the context of business activities (ICESCR)",
    "e-c-12-gc-25": "General Comment No. 25 on science and economic, social and cultural rights (ICESCR art. 15)",
    "e-c-12-gc-26": "General Comment No. 26 on land and economic, social and cultural rights (ICESCR)",
    "e-c-12-gc-27": "General Comment No. 27 on the environmental dimension of sustainable development (ICESCR)",
    "e-1998-22": "General Comment No. 7: The right to adequate housing: Forced evictions (ICESCR art. 11)",
}

# The mandates of the Special Procedures in words, where the label in the data is too short
MANDATE = {
    "SR Contemporary Slavery": "contemporary forms of slavery",
    "SR Development": "the right to development",
    "SR Disability": "the rights of persons with disabilities",
    "SR Education": "the right to education",
    "SR Environment": "human rights and the environment",
    "SR Executions": "extrajudicial, summary or arbitrary executions",
    "SR Food": "the right to food",
    "SR Health": "the right to health",
    "SR Independence of Judges and Lawyers": "the independence of judges and lawyers",
    "SR Indigenous Peoples": "the rights of Indigenous Peoples",
    "SR Migrants": "the human rights of migrants",
    "SR Privacy": "the right to privacy",
    "SR Sale of Children": "the sale and sexual exploitation of children",
    "SR Trafficking": "trafficking in persons",
    "SR Truth Justice and Reparation": "truth, justice and reparation",
    "SR Water and Sanitation": "the human rights to water and sanitation",
    "WG African Descent": "People of African Descent",
    "WG Peasants": "the Rights of Peasants",
}
# Holders whose office had another name, with the last year of their reports under it (or one document)
FORMER_OFFICE = {
    ("SR Cultural Rights", "Farida Shaheed"): ("Independent Expert", 2011),
    ("SR Environment", "John H. Knox"): ("Independent Expert", 2015),
    ("SR Human Rights Defenders", "Hina Jilani"): ("Special Representative of the Secretary-General", 2008),
    ("SR Internally Displaced Persons", "Walter Kälin"): ("Representative of the Secretary-General", 2010),
    ("SR Minority Issues", "Gay McDougall"): ("Independent Expert", 2011),
    ("SR Minority Issues", "Rita Izsák-Ndiaye"): ("Independent Expert", 2013),
    ("SR Water and Sanitation", "Catarina de Albuquerque"): ("Independent Expert", 2010),
    "a-hrc-25-56": ("Independent Expert", 2014),
    "e-cn-4-sub-2-200-rev-1": ("Special Rapporteur of the Sub-Commission", 1960),
}

# The organ a report went to, from its symbol (_unOrgan in the app)
ORGAN = (("A/HRC/", "United Nations Human Rights Council"), ("E/CN.4/", "United Nations Commission on Human Rights"),
         ("A/CONF", "United Nations"), ("A/", "United Nations General Assembly"), ("", "United Nations"))
# A report title that names the mandate itself
OFFICE = re.compile(r"Special Rapporteur|Independent Expert|Working Group|Representative")

# The last date on which all the pages changed (set it when a change is published), for the sitemap
PAGES_CHANGED = "2026-12-31"


def esc(s) -> str:
    return html.escape(str(s or ""), quote=True)


def load_corpus():
    docs = {d["docId"]: d for d in json.load(open(DOCS / "documents.json"))}
    for d in json.load(open(DOCS / "jur" / "documents-lite.json")):
        docs.setdefault(d["docId"], d)
    paras = defaultdict(list)
    for p in json.load(open(DOCS / "corpus.json")):
        paras[p["docId"]].append(p)
    for f in sorted(glob.glob(str(DOCS / "sp" / "shards" / "*.json"))):
        for p in json.load(open(f)):
            paras[p["docId"]].append(p)
    for f in sorted(glob.glob(str(DOCS / "jur" / "shards" / "*.json"))):
        shard = json.load(open(f))           # {shardId, documents: [docId…], paragraphs: [...]}
        for p in shard.get("paragraphs") or []:
            paras[p["docId"]].append(p)
    for ps in paras.values():
        ps.sort(key=lambda p: p.get("idx", 0))
    cites = json.load(open(DOCS / "citations" / "index.json"))
    return docs, paras, cites


def para_label(p) -> str:
    """The paragraph number as printed (jurisprudence ids can be 4.2, OP1-3…); a preamble has none."""
    if p.get("isPreamble"):
        return "Preamble"
    for k in ("paragraphId", "n"):
        v = p.get(k)
        if v not in (None, "", 0):
            return str(v)
    return str(p.get("idx"))


def anchor(p) -> str:
    if p.get("isPreamble"):                                    # its own address, so #p1 is always paragraph 1
        return "preamble"
    return "p" + re.sub(r"[^0-9A-Za-z.-]+", "-", para_label(p))


def text_html(p, a) -> tuple[str, list]:
    """Paragraph text with footnote markers as links; returns (html, notes used)."""
    notes = {int(f["n"]): f.get("resolvedText") or f.get("text") or "" for f in (p.get("footnotes") or []) if isinstance(f, dict) and "n" in f}
    used = []
    out, last = [], 0
    t = str(p.get("text") or "")
    for m in MARKER.finditer(t):
        out.append(esc(t[last:m.start()]))
        n = int(m.group(1))
        if n in notes:
            out.append(f'<sup class="fn"><a href="#{a}-fn{n}" id="{a}-r{n}">{n}</a></sup>')
            used.append((n, notes[n]))
        last = m.end()
    out.append(esc(t[last:]))
    body = "".join(out).replace("\n", "<br>")
    # the number printed beside the paragraph is not repeated at its start
    body = re.sub(rf"^{re.escape(para_label(p).rstrip('.'))}\.\s+", "", body)
    return body, used


def doc_meta(d):
    kind = d.get("type", "gc")
    symbol = d.get("signature") or d.get("symbol") or d["docId"]
    name = d.get("name") or d.get("title") or symbol
    date = d.get("adoptionDate") or (str(d.get("year")) if d.get("year") else "")
    body = d.get("committee") or d.get("treaty") or ""
    return kind, symbol, name, date, body


def clip(s, n) -> str:
    """The text on one line, cut at a word when longer than n characters."""
    s = re.sub(r"\s+", " ", html.unescape(str(s or ""))).strip()
    return s if len(s) <= n else s[:n].rsplit(" ", 1)[0].rstrip(" ,;:–—(") + "…"


def doc_year(d) -> str:
    """The year of the document. For a decision `year` is the year the communication
    was registered, so the year of adoption is used (or none)."""
    if d.get("type") != "jur":
        return str(d.get("year") or "")
    m = re.search(r"\d{4}", f"{d.get('adoptionYear') or ''} {d.get('adoptionDate') or ''}")
    return m[0] if m else ""


def gc_title(d) -> str:
    """“General Comment No. 36: Right to life (ICCPR art. 6)” from the name in documents.json."""
    treaty = COMMITTEE[d["committee"]][2]
    if d["docId"] in GC_TITLE:
        return GC_TITLE[d["docId"]]
    m = re.match(r"General (comment|recommendation) No\. ?0?(\d+)(?: \([^)]*\d{4}\))?[:,]?\s*(.*)", clip(d["name"], 999), re.I)
    if not m:
        return f"{clip(d['name'], 110)} ({treaty})"  # a new comment with an unusual name still gets a page
    label, topic, art = f"General {m[1].capitalize()} No. {m[2]}", m[3], ""
    a = re.match(r"article (\d+)(?: of the Convention)?(?:: (.+)| \((.+)\))$", topic, re.I)
    b = re.match(r"(.+?) \(art(?:icle|\.) ?(\d+)[^()]*(?:\(\d\)[^()]*)?\)$", topic, re.I)
    if a:
        art, topic = a[1], a[2] or a[3]
    elif b:
        topic, art = b[1], b[2]
    joined = f" {topic}" if re.match(r"(on|concerning|relating to) ", topic) else f": {topic[:1].upper()}{topic[1:]}"
    return f"{label}{joined} ({treaty}{f' art. {art}' if art else ''})"


def decision_title(d) -> str:
    """“Alekseev v. Russian Federation (Human Rights Committee, 2013)”. A decision without
    the author's name goes by its number; where the name lists several States (JURIS adds
    the State of removal to the State party) the title gives none."""
    name = re.sub(r"\.\.+", ".", re.sub(r"\bv\.(?=[A-Z])", "v. ", clip(d.get("name"), 9999)))
    name = re.sub(r" *\[name\.? deleted\]", "", name)
    who = COMMITTEE[d["committee"]][0]
    year = doc_year(d)
    m = re.match(r"(.*\S) v\.? (.+)$", name)
    if name.startswith("Follow-up report") or (name.startswith("v. ") and not d.get("communicationNumbers")):
        what = "Follow-up report on individual communications"
    elif m:
        author, state = m[1], m[2]
        if len(name) > 90:
            author = re.split(r" \(|, | and ", re.sub(r"^and ", "", author))[0] + " et al."
        what = author if re.search(r",\S", state) else f"{author} v. {state}"
    else:
        nos = re.findall(r"\d+/\d{4}", name) or d.get("communicationNumbers") or []
        state = d.get("stateParty") or d.get("country") or ""
        what = name if not nos else f"Communication{'s Nos.' if len(nos) > 1 else ' No.'} {', '.join(nos[:-1])}{' and ' if len(nos) > 1 else ''}{nos[-1]}"
        if nos and state and not re.search(r",\S", state):
            who = f"{state}, {who}"
    return f"{clip(what, 110)} ({who}{f', {year}' if year else ''})"


def mandate_name(d) -> str:
    """“Special Rapporteur on the right to food” from the label “SR Food”."""
    label = d["committee"]
    office, until = FORMER_OFFICE.get(d["docId"]) or FORMER_OFFICE.get((label, d.get("mandate")), ("", 0))
    if d["year"] > until:
        office = {"SR": "Special Rapporteur", "IE": "Independent Expert", "WG": "Working Group"}.get(label[:2])
        if not office:
            return label
    return f"{office} on {MANDATE.get(label) or (label[3:] if label[:2] == 'WG' else label[3:].lower())}"


def report_gist(ps) -> str:
    """The sentence in which a report says what it is about, or else its section headings."""
    about = re.compile(r".{0,110}\b(present|current|this|the) report\b.{0,160}?\b(focuses|examines|explores|addresses|analy[sz]es|considers|discusses|highlights|assesses|looks at|deals with|is devoted|studies|reviews|outlines|sets out|describes|identifies|presents|provides an?)\b", re.I)
    for p in ps[:15]:
        text = clip(re.sub(r"^\d+\.\s+", "", MARKER.sub("", p.get("text") or "")), 9999)
        for sentence in re.split(r"(?<=[a-z”)]\.)(?<!sect\.)(?<!para\.)(?<!chap\.)\s+(?=[A-Z“])", text):
            if len(sentence) > 90 and about.match(sentence) and not re.match(r"\d", sentence) and not re.search(r"\b[AE]/[A-Z0-9]", sentence):
                return sentence
    heads = dict.fromkeys(re.sub(r"^([IVXLC]+|[A-Z]|\d+)\.\s*", "", clip(p["section"][0], 90)) for p in ps if p.get("section"))
    heads = [h.capitalize() if h.isupper() else h for h in heads
             if h and not re.match(r"(introduction|activities|conclusions?|recommendations?|annex|summary|contents|acknowledg)", h, re.I)]
    return f"Sections: {'; '.join(heads)}." if heads else "Full text by paragraph."


def head(d, ps, lang="en") -> tuple[str, str]:
    """Title and description of the page, as search engines and shared links show them."""
    kind, symbol, name, date, body = doc_meta(d)
    if lang == "es":
        first = next((MARKER.sub("", p["text"]) for p in ps if not p.get("_en") and len(p.get("text", "")) > 80), "")
        return (f"{clip(name, 110)} – texto {'completo ' if d.get('esAlignment') == 'full' else ''}en español, {symbol}",
                clip(f"{COMMITTEE[body][1]}, {doc_year(d)}. {re.sub(r'^[0-9]+[.] +', '', first)}", 300))
    if kind == "gc":
        title = gc_title(d)
        replaced = f"Replaced by {d['supersededBy']}. " if d.get("status") == "superseded" and d.get("supersededBy") else ""
        desc = f"{COMMITTEE[body][0]}, {date}. {replaced}{d.get('abstract') or ''}"
    elif kind == "jur":
        title = decision_title(d)
        nos = list(dict.fromkeys(re.findall(r"\d+/\d{4}", f"{name} {d.get('communicationNumbers') or ''}")))
        state = d.get("stateParty") or d.get("country") or ""
        state = "" if re.search(r",\S", state) else state
        outcome = {"violation_found": "violation found", "merits_no_violation": "no violation found", "inadmissible": "inadmissible", "discontinued": "discontinued", "admissible": "admissible"}.get(d.get("outcome"))
        merits = outcome in ("violation found", "no violation found") and body not in ("CAT", "CERD")
        what = "Document" if not (nos or state) else "Views" if merits else "Decision"
        desc = " ".join(x for x in (
            f"{what} of the {COMMITTEE[body][0]}{' on communication No. ' + nos[0] if len(nos) == 1 else ''}{', ' + date.lstrip('0') if date else ''}.",
            f"State party: {state}." if state else "",
            f"Outcome: {outcome}." if outcome and what != "Document" else "",
            "Full text by paragraph, with links to the decisions and general comments it cites.") if x)
    else:
        mandate = mandate_name(d)
        named = OFFICE.search(name)
        short = d.get("nameShort") or name  # some short names are only the first characters of the name
        title = f"{clip(name if len(name) <= 110 or name.startswith(short) else short, 110)} ({'' if named else mandate + ', '}{doc_year(d)})"
        holder = d.get("mandate") or ""
        desc = f"Report of the UN {mandate}{f' ({holder})' if holder not in ('', 'Working Group') else ''}, {date}. {report_gist(ps)}"
    return f"{title} – full text, {symbol}".replace(" — ", " – "), clip(desc, 300).replace(" — ", " – ").replace("….", "…")


def oscola(d, kind, symbol, name, date, body) -> str:
    """Citation stem in the form the app's OSCOLA export uses: a Special
    Procedures report is cited by the organ it went to (from the symbol), never
    by the mandate or its holder."""
    if kind == "sp":
        organ = "UNHRC" if symbol.startswith("A/HRC/") else "UNGA" if symbol.startswith("A/") else "UNCHR" if symbol.startswith("E/CN.4/") else body
        return f"{organ} ‘{name}’ ({date}) UN Doc {symbol}"
    if kind == "jur":
        return f"{name} ({body}, {date}) UN Doc {symbol}"
    return f"{body} ‘{name}’ ({date}) UN Doc {symbol}"


def provenance(d) -> str:
    """The reader's text-quality banner, for Special Procedures reports whose
    text does not come from the Word file on UN Documents."""
    if d.get("type") != "sp" or d.get("textSource") == "documents.un.org docx":
        return ""
    if d.get("textSource") == "documents.un.org pdf (docx pending)":
        return ('<aside class="note warn">A recent report: UN Documents has not yet published its Word file, so the text '
                'comes from the PDF. Footnotes and headings may be incomplete until it is rebuilt from the Word file; '
                'check quotations against the official text.</aside>')
    if d.get("textSource") == "documents.un.org pdf (layout)":
        msg = ("From PDF: no Word file exists for this report, so its text was re-cut from the PDF layout. "
               "In such reports about one paragraph in nine may still show a slip, often OCR in older scans.")
    else:
        msg = ("PDF, unreviewed: this report still carries its original PDF extraction. About one paragraph "
               "in six may be cut short or have a heading or footnote run into it.")
    return f'<aside class="note warn">{esc(msg)} We are working on it; check quotations against the official text.</aside>'


def iso_date(d, sep="-") -> str:
    """1981-07-30, or 1990-11 or only the year where the data give no more."""
    m = re.fullmatch(r"(?:(\d{1,2})\.? )?([A-Z][a-z]{2})[a-z]*,? (\d{4})", (d.get("adoptionDate") or "").strip())
    if not m:
        return doc_year(d)
    month = "JanFebMarAprMayJunJulAugSepOctNovDec".index(m[2]) // 3 + 1
    return sep.join([m[3], f"{month:02}"] + ([m[1].zfill(2)] if m[1] else []))


def authors(d, lang="en") -> list[str]:
    """The committees of a general comment or decision; for a report, its mandate."""
    if d.get("type") == "sp":
        return [mandate_name(d)]
    return [COMMITTEE[c][lang == "es"] for c in d.get("committees") or [d["committee"]]]


def citation_meta(d, url, lang="en") -> str:
    """What Zotero and other reference managers save from the page, by the rules of
    updateScholarlyMeta in the app: a comment or a report is a Report with the UN symbol
    as its number, a decision is a Case."""
    kind, symbol, name, _, body = doc_meta(d)
    tags = [("citation_title", name), ("citation_publication_date", iso_date(d, "/")),
            ("citation_language", lang), ("citation_public_url", url)]
    if "/D/" in symbol and "-corr-" not in d["docId"]:  # not a follow-up report or a corrigendum
        tags += [("z:itemType", "case"), ("z:court", COMMITTEE[body][0]), ("z:docketNumber", f"UN Doc {symbol}")]
    else:
        who = authors(d, lang)
        if kind == "sp":  # OSCOLA: the author is the organ the report went to, the mandate stands in the title
            who = [next(organ for start, organ in ORGAN if symbol.startswith(start))]
            if not OFFICE.search(name):
                tags[0] = ("citation_title", f"{name}: Report of the {mandate_name(d)}")
        # Zotero splits authors at a comma: one at the end keeps an institution whole, one inside makes two persons of it
        short = "Comité DESC" if lang == "es" else "CESCR"
        tags += [("citation_author", f"{short if ',' in w else w},") for w in who]
        tags += [("citation_technical_report_institution", "United Nations"),
                 ("citation_technical_report_number", f"UN Doc {symbol}")]
        if lang == "en":
            tags.append(("citation_abstract", d.get("abstract")))
    return "\n".join(f'<meta name="{n}" content="{esc(c)}">' for n, c in tags if c)


def json_ld(d, url, n_paras, lang="en"):
    kind, symbol, name, date, body = doc_meta(d)
    t = "Report" if kind == "sp" else "CreativeWork"
    genre = {"gc": "General Comment / General Recommendation", "jur": "Treaty-body decision on an individual communication", "sp": "Special Procedures thematic report"}[kind]
    ld = {
        "@context": "https://schema.org",
        "@type": t,
        "@id": url,
        "url": url,
        "name": name,
        "identifier": symbol,
        "genre": genre,
        "inLanguage": lang,
        "author": [{"@type": "Organization", "name": a} for a in authors(d, lang)],
        "datePublished": iso_date(d),
        "sameAs": d.get("link"),
        "isPartOf": {
            "@type": "Dataset",
            "@id": SITE + "#dataset",
            "name": "UN Human Rights Database (UNHRDB)",
            "url": SITE,
            "identifier": DOI,
            "description": (
                "Curated paragraph-level corpus of UN human rights law: Treaty Body General "
                "Comments and Recommendations, individual-communication decisions, and "
                "thematic Special Procedures reports. Records are keyed to UN document "
                "symbols and paragraph numbers with metadata and annotations. The licence "
                "applies to the curation; the underlying UN documents retain their original terms."
            ),
            "creator": [
                {"@type": "Person", "@id": SITE + "#author", "name": "Łukasz Szoszkiewicz",
                 "sameAs": "https://orcid.org/0000-0001-6671-2893"},
                {"@type": "Person", "name": "Zuzanna Kowalska"},
            ],
            "license": "https://creativecommons.org/licenses/by-nc-sa/4.0/",
        },
        "numberOfItems": n_paras,
    }
    return json.dumps({k: v for k, v in ld.items() if v}, ensure_ascii=False)


def has_es(d) -> bool:
    return d.get("esAlignment") in ("full", "partial")


def spanish_view(d, ps, es):
    """The document and its paragraphs as the Spanish page shows them: Spanish title,
    text, notes and headings where corpus.es.json has them, English (`_en`) elsewhere."""
    dv = {**d, "name": d.get("nameEs") or d.get("name"), "nameShort": d.get("nameShortEs") or d.get("nameShort")}
    out = []
    for p in ps:
        e = es.get(p["id"])
        out.append({**p, "text": e["text"], "footnotes": e.get("footnotes") or [], "section": e.get("section") or p.get("section")}
                   if e else {**p, "_en": True})
    return dv, out


def render(d, ps, cites, docs, lang="en") -> tuple[str, str]:
    kind, symbol, name, date, body = doc_meta(d)
    prefix = "es/" if lang == "es" else ""
    url = f"{SITE}{prefix}d/{d['docId']}/"
    coll, character = COLLECTION.get(kind, COLLECTION["gc"])
    title, desc = head(d, ps, lang)
    app = (f"{SITE}?p={ps[0]['id']}" if ps else SITE) + ("&lang=es" if lang == "es" and ps else "")
    alternates = (f'<link rel="alternate" hreflang="en" href="{SITE}d/{d["docId"]}/">'
                  f'<link rel="alternate" hreflang="es" href="{SITE}es/d/{d["docId"]}/">') if has_es(d) else ""
    sub = []
    if kind == "sp" and d.get("mandate"):
        sub.append(f"Mandate-holder: {esc(d['mandate'])}")
    if kind == "jur" and d.get("country"):
        sub.append("State party: " + ", ".join(f'<a href="../../country/{state_slug(c)}/">{esc(c)}</a>' for c in d["country"].split(",")))
    if kind == "jur" and d.get("outcome"):
        sub.append(f"Outcome: {esc(str(d['outcome']).replace('_', ' '))}")

    # body
    rows, prev, seen = [], [], {}

    def own(a):                                                # numbers and headings repeat in annexes, tables and separate opinions
        seen[a] = k = seen.get(a, 0) + 1
        return a if k == 1 else f"{a}_{k}"

    toc = []
    md = [f"# {name}", "", f"{symbol} · {body} · {date}", "", f"Source: {d.get('link') or ''} · UNHRDB: {url}", "", f"> {character}", ""]
    for p in ps:
        sec = p.get("section") or []
        if isinstance(sec, str):
            sec = [sec]
        common = 0
        while common < min(len(sec), len(prev)) and sec[common] == prev[common]:
            common += 1
        for depth in range(common, len(sec)):
            hid = own("s-" + re.sub(r"[^0-9a-z]+", "-", sec[depth].lower()).strip("-")[:60])
            rows.append(f'<h{min(depth + 2, 5)} id="{esc(hid)}">{esc(sec[depth])}</h{min(depth + 2, 5)}>')
            toc.append((depth, sec[depth], hid))
            md += ["#" * min(depth + 2, 5) + " " + sec[depth], ""]
        prev = sec
        a = own(anchor(p))
        label, pn = (para_label(p), "pn pre") if p.get("isPreamble") else (f"¶{para_label(p)}", "pn")
        txt, used = text_html(p, a)
        notes = "".join(f'<li id="{a}-fn{n}" value="{n}">{esc(t)} <a href="#{a}-r{n}" aria-label="back">↩</a></li>' for n, t in used)
        # notes without a marker in the text (they hang on a heading); the reader lists them the same way
        loose = [f for f in p.get("footnotes") or [] if f.get("anchored") is False and f.get("text")]
        unmarked = "".join(f'<li id="{a}-fn{f["n"]}" value="{f["n"]}">{esc(f["text"])}</li>' for f in loose)
        if unmarked:
            unmarked = f'<p class="notes">Notes not marked in the text</p><ol class=notes>{unmarked}</ol>'
        lang_attr = ' lang="en"' if p.get("_en") else ""      # an English paragraph on a Spanish page
        rows.append(
            f'<section class="para" id="{esc(a)}"{lang_attr}><a class="{pn}" href="#{esc(a)}" title="Link to this paragraph">{esc(label)}</a>'
            f'<div class="pt"><p>{txt}</p>{f"<ol class=notes>{notes}</ol>" if notes else ""}{unmarked}</div></section>')
        plain = MARKER.sub(lambda m: f"[^{m.group(1)}]", p.get("text") or "")
        md.append(f"**{label}** {plain}")
        for n, t in used:
            md.append(f"[^{n}]: {t}")
        md.append("")

    c = cites.get(d["docId"]) or {}

    def cite_list(items):
        lis = []
        for other, count, *_ in items[:40]:
            o = docs.get(other)
            if not o:
                continue
            href = f"{SITE}d/{other}/" if lang == "es" else f"../{other}/"     # Spanish pages exist for GCs only
            lis.append(f'<li><a href="{esc(href)}">{esc(o.get("signature") or o.get("symbol") or other)}</a> {esc(o.get("nameShort") or o.get("name") or "")}</li>')
        return "".join(lis)

    cited_by, cites_out = cite_list(c.get("citedBy") or []), cite_list(c.get("cites") or [])
    toc_html = "".join(f'<li class="d{dep}"><a href="#{esc(h)}">{esc(t)}</a></li>' for dep, t, h in toc)
    citation = esc(oscola(d, kind, symbol, name, date, body))
    page = f"""<!doctype html>
<html lang="{lang}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}">
<link rel="canonical" href="{url}">{alternates}
{citation_meta(d, url, lang)}
<meta property="og:type" content="article"><meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(desc)}">
<meta property="og:url" content="{url}"><meta property="og:site_name" content="UN Human Rights Database (UNHRDB)">
{PREVIEW}
<link rel="stylesheet" href="../static.css">
<script>/* cookie-free page counter (GoatCounter); not for Do-Not-Track or automation */
if(navigator.doNotTrack!=="1"&&window.doNotTrack!=="1"&&!navigator.webdriver&&location.hostname.indexOf("github.io")>-1){{var g=document.createElement("script");g.async=true;g.src="https://gc.zgo.at/count.js";g.dataset.goatcounter="https://lszoszk.goatcounter.com/count";document.head.appendChild(g)}}</script>
<script type="application/ld+json">{json_ld(d, url, len(ps), lang)}</script>
</head><body>
<header class="top"><a class="brand" href="{SITE}">UNHRDB</a> <span class="crumbs">› <a href="{SITE}d/#{kind}">{esc(coll)}</a> › <a href="{SITE}{body_path(body)}">{esc(body)}</a></span></header>
<main>
<p class="sym">{esc(symbol)}</p>
<h1>{esc(name)}</h1>
<p class="meta">{esc(body)} · {esc(date)}{' · ' + ' · '.join(sub) if sub else ''} · {len(ps)} paragraphs</p>
<p class="actions"><a href="{esc(app)}">Search and read in the UNHRDB app</a> · <a href="{esc(d.get('link') or '')}">Official text (UN Documents)</a>{f' · <a href="{SITE}es/d/{esc(d["docId"])}/" hreflang="es">Texto en español</a>' if lang == "en" and has_es(d) else ''}{f' · <a href="{SITE}d/{esc(d["docId"])}/" hreflang="en">English text</a>' if lang == "es" else ''}</p>
<aside class="note">{esc(character)} Cite as: {citation}, para [n].</aside>
{provenance(d)}
{f'<nav class="toc"><h2>Contents</h2><ol>{toc_html}</ol></nav>' if toc else ''}
<article>
{''.join(rows)}
</article>
{f'<section class="links"><h2>Cited in UNHRDB by</h2><ul>{cited_by}</ul></section>' if cited_by else ''}
{f'<section class="links"><h2>Cites</h2><ul>{cites_out}</ul></section>' if cites_out else ''}
</main>
<footer>Text: United Nations, reproduced from {esc(symbol)} as published; check the official text before relying on it. Database: Szoszkiewicz &amp; Kowalska, <a href="{DOI}">UNHRDB — UN Human Rights Database</a> (Zenodo), CC BY-NC-SA 4.0. Page views are counted with cookie-free <a href="https://www.goatcounter.com/">GoatCounter</a>.<br>Part of <a href="https://lszoszk.github.io/humanrights/">Human Rights Law as Data</a>, together with <a href="https://lszoszk.github.io/UnitedNations_recommendations/">UHRI+</a> (UN recommendations), <a href="https://lszoszk.github.io/hrc-voting/">HRC Voting</a>, <a href="https://lszoszk.github.io/travaux-preparatoires/">UN Travaux Préparatoires</a>, <a href="https://lszoszk.github.io/ECHR-Dashboard/">HUDOC Researcher</a> and <a href="https://lszoszk.github.io/african-charter-researcher/">African Charter Researcher</a>.</footer>
</body></html>
"""
    return page, "\n".join(md) + "\n"


# The picture a shared link shows; one for all pages (docs/assets/social-card.png).
PREVIEW = """<meta property="og:image" content="https://lszoszk.github.io/generalcomments/assets/social-card.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="627">
<meta property="og:image:alt" content="UNHRDB: 320,000+ paragraphs of UN human rights law, searchable and citable">
<meta name="twitter:card" content="summary_large_image">"""


CSS = """:root{--ink:#1d1b18;--ink2:#5a554d;--paper:#faf7f2;--rule:#e2dccf;--accent:#8a2131}
@media (prefers-color-scheme:dark){:root{--ink:#ece6da;--ink2:#a8a092;--paper:#1b1916;--rule:#3a352d;--accent:#e08a96}}
body{margin:0;background:var(--paper);color:var(--ink);font:17px/1.65 "Source Serif 4",Georgia,serif}
a{color:var(--accent)}
.top{padding:12px 20px;border-bottom:1px solid var(--rule);font:13px/1.4 ui-monospace,Menlo,monospace}
.brand{font-weight:700;text-decoration:none}
main{max-width:760px;margin:0 auto;padding:24px 20px 60px}
.sym{font:13px ui-monospace,Menlo,monospace;color:var(--ink2);margin:0}
h1{font-size:28px;line-height:1.25;margin:.2em 0 .3em}
.meta,.actions{color:var(--ink2);font-size:14px;margin:.3em 0}
.note.warn{border-left-color:#b7791f}
.note{border-left:3px solid var(--accent);padding:8px 12px;margin:16px 0;font-size:14px;color:var(--ink2);background:rgba(0,0,0,.03)}
.toc{font-size:14px;border:1px solid var(--rule);padding:8px 16px;margin:16px 0}.toc ol{list-style:none;padding:0}.toc .d1{padding-left:1em}.toc .d2{padding-left:2em}.toc .d3{padding-left:3em}
h2,h3,h4,h5{font-family:ui-monospace,Menlo,monospace;font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:var(--accent);margin:2em 0 .6em}
h3,h4,h5{text-transform:none;letter-spacing:0;font-size:14px}
.para{display:grid;grid-template-columns:52px 1fr;gap:8px;margin:0 0 1em}
.pn{font:13px ui-monospace,Menlo,monospace;color:var(--ink2);text-decoration:none;padding-top:4px}.pre{font-size:11px}
.pt p{margin:0}.fn a{text-decoration:none;font-size:.75em}
.notes{font-size:13px;color:var(--ink2);margin:.4em 0 0;padding-left:1.4em}
.links{font-size:14px}.links ul{padding-left:1.2em}
.kpi{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:12px;margin:20px 0}.kpi div{border-top:2px solid var(--accent);padding-top:6px}
.kpi dt{font-size:14px;line-height:1.35;color:var(--ink2)}.kpi dd{margin:0;font-size:26px;line-height:1.2}
.cases{list-style:none;padding:0;margin:8px 0 0}.cases li{border-top:1px solid var(--rule);padding:9px 0;line-height:1.4}
.cases span{display:block;font-size:14px;color:var(--ink2)}.cases b{font-weight:600;color:var(--ink)}
summary{cursor:pointer;color:var(--accent);font-size:15px;padding:10px 0;border-top:1px solid var(--rule)}
.az{list-style:none;padding:0;columns:3 200px;column-gap:28px}.az li{break-inside:avoid;padding:3px 0;line-height:1.4}.az span{color:var(--ink2);font-size:14px}.wide{columns:2 300px}
footer{max-width:760px;margin:0 auto;padding:20px;border-top:1px solid var(--rule);font-size:12px;color:var(--ink2)}
@media (max-width:600px){.para{grid-template-columns:1fr}.pn{padding:0}.kpi{grid-template-columns:1fr 1fr}.az,.wide{columns:1}.az li{padding:8px 0}}
"""


def index_page(docs, have):
    groups = defaultdict(lambda: defaultdict(list))
    for doc_id in have:
        d = docs[doc_id]
        kind, symbol, name, date, body = doc_meta(d)
        groups[kind][body].append((d.get("year") or 0, symbol, d.get("nameShort") or name, doc_id))
    parts = []
    for kind in ("gc", "jur", "sp"):
        if kind not in groups:
            continue
        parts.append(f'<h2 id="{kind}">{esc(COLLECTION[kind][0])}</h2>')
        if kind == "jur":
            parts.append('<p><a href="../country/">The same decisions by State</a></p>')
        for body in sorted(groups[kind]):
            items = sorted(groups[kind][body], reverse=True)
            lis = "".join(f'<li><a href="{esc(i)}/">{esc(s)}</a> {esc(n)} ({y})</li>' for y, s, n, i in items)
            parts.append(f"<h3>{esc(body)} ({len(items)})</h3><ul>{lis}</ul>")
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>All documents · UN Human Rights Database (UNHRDB)</title>
<meta name="description" content="Every document in the UN Human Rights Database: Treaty Body General Comments, treaty-body decisions and Special Procedures reports, each with its full paragraph-level text.">
<link rel="canonical" href="{SITE}d/"><meta property="og:title" content="All documents · UN Human Rights Database (UNHRDB)">
<meta property="og:description" content="Every document in the UN Human Rights Database: Treaty Body General Comments, treaty-body decisions and Special Procedures reports, each with its full paragraph-level text."><meta property="og:url" content="{SITE}d/">
{PREVIEW}
<link rel="stylesheet" href="static.css"></head><body>
<header class="top"><a class="brand" href="{SITE}">UNHRDB</a> › All documents</header><main><h1>All documents</h1><p>See also: <a href="../committee/">general comments by committee</a>, <a href="../mandate/">reports of Special Procedures by mandate</a> and <a href="../country/">treaty body decisions by State</a></p>{''.join(parts)}</main><footer>Part of <a href="https://lszoszk.github.io/humanrights/">Human Rights Law as Data</a>, together with <a href="https://lszoszk.github.io/UnitedNations_recommendations/">UHRI+</a> (UN recommendations), <a href="https://lszoszk.github.io/hrc-voting/">HRC Voting</a>, <a href="https://lszoszk.github.io/travaux-preparatoires/">UN Travaux Préparatoires</a>, <a href="https://lszoszk.github.io/ECHR-Dashboard/">HUDOC Researcher</a> and <a href="https://lszoszk.github.io/african-charter-researcher/">African Charter Researcher</a>.</footer></body></html>
"""


# ── Decisions by State ───────────────────────────────────────────────────────
STATE = {"Czech Republic": "Czechia", "Ivory Coast": "Côte d’Ivoire",                       # short names, as in UHRI+
         "United Kingdom of Great Britain and Northern Ireland": "United Kingdom"}
THE = ("Central African", "Democratic ", "Dominican", "Netherlands", "Philippines", "Republic of ", "Russian ", "State of ", "United ")
OUTCOME = {"violation_found": "Violation found", "merits_no_violation": "No violation found", "inadmissible": "Inadmissible", "discontinued": "Discontinued", "admissible": "Admissible"}
MONTHS = "January February March April May June July August September October November December".split()
GAPS = "https://github.com/lszoszk/generalcomments/blob/main/docs/jur-coverage/missing-cases.csv"
UHRI = "https://lszoszk.github.io/UnitedNations_recommendations/country/"
HRC = "https://lszoszk.github.io/hrc-voting/country/"
# HRC Voting has pages only for States that voted there, some of them under another name.
HRC_SLUG = {"czechia": "czech-republic", "democratic-republic-of-the-congo": "dr-congo", "united-republic-of-tanzania": "tanzania"}
NO_HRC = set("""cambodia central-african-republic chad equatorial-guinea guyana jamaica malta monaco new-zealand
saint-vincent-and-the-grenadines serbia seychelles state-of-palestine suriname tajikistan timor-leste trinidad-and-tobago
turkmenistan""".split())
LISTS = {"country": ("Decisions by State", "State"), "committee": ("General comments by committee", "committee"),
         "mandate": ("Special Procedures by mandate", "mandate")}            # folder → name in the breadcrumb, in the page counter
FIRST_CASES = 10         # decisions of a committee shown before "Show earlier decisions"


def state_name(country) -> str:
    """“Venezuela” from “Venezuela (Bolivarian Republic of)”."""
    name = re.sub(r"\s*\(.*\)$", "", country)
    return STATE.get(name, name)


def state_slug(country) -> str:
    """The address of the State's page, the same as in UHRI+."""
    name = unicodedata.normalize("NFKD", state_name(country).replace("’", "'")).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def plural(n, word) -> str:
    return f"{n:,} {word}{'' if n == 1 else 's'}"


def adopted(d) -> tuple[tuple, str]:
    """Sort key and printed date of a decision. Where the document gives no full date
    (“… July 2009”), it comes from the OHCHR catalogue, or else only the year is given."""
    for raw in (d.get("adoptionDate"), d.get("jurisDecisionDate")):
        m = re.search(r"(\d{1,2})\.?\s?([A-Za-z]{3})[a-z]*\.?\s?(\d{4})", raw or "")
        month = next((i for i, x in enumerate(MONTHS, 1) if m and x[:3].lower() == m[2].lower()), 0)
        if month:
            return (int(m[3]), month, int(m[1])), f"{int(m[1])} {MONTHS[month - 1]} {m[3]}"
    return (int(doc_year(d) or 0), 0, 0), doc_year(d)


def is_decision(d) -> bool:
    """Not a follow-up report (which may cover several States) and not a corrigendum."""
    name = d.get("name") or ""
    return not (d.get("jurisDecisionType") == "Follow-up report" or name.startswith("Follow-up report")
                or (name.startswith("v. ") and not d.get("communicationNumbers")) or "-corr-" in d["docId"])


def case_item(d) -> str:
    link = f'<li><a href="../../d/{esc(d["docId"])}/">'
    date, symbol = adopted(d)[1], doc_meta(d)[1]
    if not is_decision(d):
        name = "Corrigendum" if "-corr-" in d["docId"] else "Follow-up report on individual communications"
        return f'{link}{name}</a><span>{" · ".join(esc(x) for x in (date, symbol) if x)}</span></li>'
    outcome, topic = OUTCOME.get(d.get("outcome")), d.get("subjectMatter") or ""
    topic = clip("; ".join(topic) if isinstance(topic, list) else topic, 160)
    facts = " · ".join(x for x in (f"<b>{outcome}</b>" if outcome else "Outcome: see the text", esc(date), esc(symbol)) if x)
    return (f"{link}{esc(decision_title(d).rsplit(' (', 1)[0])}</a><span>{facts}</span>"
            + (f"<span>{esc(topic[:1].upper() + topic[1:])}</span>" if topic else "") + "</li>")


def list_shell(path, title, desc, body, name="") -> str:
    """Page of one State, committee or mandate (`name`), or the index of them."""
    url, up, folder = SITE + path, "../../" if name else "../", path.split("/")[0]
    section, counter = LISTS[folder]
    trail = [("UNHRDB", SITE), (section, f"{SITE}{folder}/")] + ([(name, url)] if name else [])
    ld = {"@context": "https://schema.org", "@graph": [
        {"@type": "CollectionPage", "@id": url, "url": url, "name": title, "description": desc, "inLanguage": "en", "isPartOf": {"@id": SITE + "#dataset"}},
        {"@type": "BreadcrumbList", "itemListElement": [{"@type": "ListItem", "position": i, "name": n, "item": u} for i, (n, u) in enumerate(trail, 1)]}]}
    crumbs = f'› <a href="../">{section}</a> › {esc(name)}' if name else f"› {section}"
    return f"""<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="website"><meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(desc)}">
<meta property="og:url" content="{url}"><meta property="og:site_name" content="UN Human Rights Database (UNHRDB)">
{PREVIEW}
<link rel="stylesheet" href="{up}d/static.css">
<script>/* cookie-free page counter (GoatCounter), one address for all {counter} pages; not for Do-Not-Track or automation */
if(navigator.doNotTrack!=="1"&&window.doNotTrack!=="1"&&!navigator.webdriver&&location.hostname.indexOf("github.io")>-1){{window.goatcounter={{path:"/generalcomments/{folder}/",title:"UNHRDB {counter} pages"}};var g=document.createElement("script");g.async=true;g.src="https://gc.zgo.at/count.js";g.dataset.goatcounter="https://lszoszk.goatcounter.com/count";document.head.appendChild(g)}}</script>
<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>
</head><body>
<header class="top"><a class="brand" href="{SITE}">UNHRDB</a> <span class="crumbs">{crumbs}</span></header>
<main>
{body}
</main>
<footer>Texts: United Nations; check the official text before relying on it. Database: Szoszkiewicz &amp; Kowalska, <a href="{DOI}">UNHRDB — UN Human Rights Database</a> (Zenodo), CC BY-NC-SA 4.0. Page views are counted with cookie-free <a href="https://www.goatcounter.com/">GoatCounter</a>.<br>Part of <a href="https://lszoszk.github.io/humanrights/">Human Rights Law as Data</a>, together with <a href="https://lszoszk.github.io/UnitedNations_recommendations/">UHRI+</a> (UN recommendations), <a href="https://lszoszk.github.io/hrc-voting/">HRC Voting</a>, <a href="https://lszoszk.github.io/travaux-preparatoires/">UN Travaux Préparatoires</a>, <a href="https://lszoszk.github.io/ECHR-Dashboard/">HUDOC Researcher</a> and <a href="https://lszoszk.github.io/african-charter-researcher/">African Charter Researcher</a>.</footer>
</body></html>
"""


def state_page(slug, items) -> str:
    labels = sorted({c for d in items for c in d["country"].split(",") if state_slug(c) == slug})
    name = state_name(labels[0])
    to = ("the " if name.startswith(THE) else "") + name
    items = sorted(items, key=lambda d: (adopted(d)[0], d["docId"]), reverse=True)
    cases, other = [d for d in items if is_decision(d)], [d for d in items if not is_decision(d)]
    tally = lambda ds: Counter(OUTCOME.get(d.get("outcome")) for d in ds)
    by = defaultdict(list)
    for d in cases:
        by[d["committee"]].append(d)
    bodies = sorted(by, key=lambda b: (-len(by[b]), b))
    parts = [f"<h1>UN treaty body decisions on complaints against {esc(to)}</h1>"]
    desc = f"Follow-up reports of UN treaty bodies on individual complaints against {to}, with full texts."
    if cases:
        first, last, n = adopted(cases[-1])[0][0], adopted(cases[0])[0][0], tally(cases)
        span = f"adopted in {first}" if first == last else f"adopted between {first} and {last}"
        desc = (f"{plural(len(cases), 'decision')} on individual complaints against {to}, {span}: "
                f"{', '.join(f'{COMMITTEE[b][0]} ({len(by[b])})' for b in bodies)}. Outcomes, topics and full texts.")
        search = f"{SITE}?scope=jur&cy={'|'.join(quote(c) for c in labels)}"
        parts.append(f"<p>UNHRDB holds {plural(len(cases), 'decision')} of UN treaty bodies on complaints (individual communications) against {esc(to)}, {span}.</p>")
        if len(cases) >= 5:                                    # fewer are read faster from the list itself
            parts += ['<dl class="kpi">' + "".join(f"<div><dt>{o}</dt><dd>{n[o]}</dd></div>" for o in OUTCOME.values() if n[o] or o != "Admissible") + "</dl>",  # rare: no tile with a zero
                      f'<p class="meta">{plural(n[None], "decision")} {"is" if n[None] == 1 else "are"} not yet classified by outcome and not included in these figures.</p>' if n[None] else ""]
        parts += [f'<p><a href="{esc(search)}">Search the text of these decisions in UNHRDB</a></p>']
        for b in bodies:
            ds, k = by[b], tally(by[b])
            outcomes = " · ".join(f"{o.lower()} {k[o]}" for o in OUTCOME.values() if k[o]) + (f" · not yet classified {k[None]}" if k[None] else "")
            parts.append(f"<h2>{esc(COMMITTEE[b][0])} ({len(ds)})</h2>" + (f'<p class="meta">{outcomes}</p>' if len(bodies) > 1 and len(ds) > 1 else "")
                         + f'<ol class="cases">{"".join(map(case_item, ds[:FIRST_CASES]))}</ol>'
                         + (f'<details><summary>Show {plural(len(ds) - FIRST_CASES, "earlier decision")}</summary>'
                            f'<ol class="cases">{"".join(map(case_item, ds[FIRST_CASES:]))}</ol></details>' if len(ds) > FIRST_CASES else ""))
    if other:
        parts.append(f"<h2>Follow-up reports and corrigenda ({len(other)})</h2>"
                     f'<ol class="cases">{"".join(map(case_item, other))}</ol>')
    parts.append(f"""<h2>How to read these numbers</h2>
<p>A committee may consider complaints only against States that have accepted this procedure under a given treaty. Therefore, a higher number of decisions does not mean a worse human rights record. The outcomes are labels assigned in UNHRDB, and a decision may find a violation of some articles only. A small number of decisions, mostly older ones, are missing, as they are not available online in English (<a href="{GAPS}">list</a>).</p>""")
    also = [] if slug == "yugoslavia" else [f'<a href="{UHRI}{slug}/">UN recommendations to {esc(to)}</a> (UHRI+)']
    if slug not in NO_HRC:
        also.append(f'<a href="{HRC}{HRC_SLUG.get(slug, slug)}/">how {esc(to)} voted in the Commission on Human Rights and the Human Rights Council</a> (HRC Voting)')
    parts.append(f"<p>See also: {' and '.join(also)}.</p>")
    title = f"{name}: UN treaty body decisions on individual complaints"
    return list_shell(f"country/{slug}/", title, clip(desc, 300), "\n".join(p for p in parts if p), name)


def state_pages(docs, have) -> dict:
    """Address → (page, date) for every State with a decision, and for their index."""
    states, names = defaultdict(list), {}
    for d in (docs[i] for i in have if docs[i].get("type") == "jur" and docs[i].get("country")):
        for slug, name in {state_slug(c): state_name(c) for c in d["country"].split(",")}.items():
            states[slug].append(d)
            names[slug] = name
    changed = lambda ds: max([PAGES_CHANGED] + [d.get("firstAddedAt") or "" for d in ds])
    pages = {f"country/{s}/": (state_page(s, ds), changed(ds)) for s, ds in sorted(states.items())}
    total = sum(is_decision(d) for d in {d["docId"]: d for ds in states.values() for d in ds}.values())
    rows = "".join(f'<li><a href="{s}/">{esc(names[s])}</a> <span>{sum(map(is_decision, states[s])) or "–"}</span></li>' for s in sorted(states))
    title = "UN treaty body decisions by State | UNHRDB"
    desc = f"{total:,} decisions of UN treaty bodies on individual complaints against {len(states)} States, with outcomes, topics and full texts."
    body = (f"<h1>UN treaty body decisions by State</h1>\n<p>UNHRDB holds {total:,} decisions of UN treaty bodies on complaints (individual communications) "
            f"against {len(states)} States. The State pages present the outcomes and topics of these decisions, with links to the full texts.</p>\n"
            f'<ul class="az">{rows}</ul>')
    return {"country/": (list_shell("country/", title, desc, body), max(date for _, date in pages.values())), **pages}


# ── General comments by committee, reports by mandate ────────────────────────
# Official names of the mandates (OHCHR list of thematic mandates, 1 January 2027; the last four from the reports)
MANDATE_FULL = {
    "IE Albinism": "on the enjoyment of human rights by persons with albinism",
    "IE Foreign Debt": "on the effects of foreign debt and other related international financial obligations of States on the full enjoyment of all human rights, particularly economic, social and cultural rights",
    "IE International Solidarity": "on human rights and international solidarity",
    "IE Older Persons": "on the enjoyment of all human rights by older persons",
    "IE Sexual Orientation and Gender Identity": "on protection against violence and discrimination based on sexual orientation and gender identity",
    "SR Adequate Housing": "on adequate housing as a component of the right to an adequate standard of living, and on the right to non-discrimination in this context",
    "SR Climate Change": "on the promotion and protection of human rights in the context of climate change",
    "SR Counter-Terrorism": "on the promotion and protection of human rights and fundamental freedoms while countering terrorism",
    "SR Cultural Rights": "in the field of cultural rights",
    "SR Environment": "on the human right to a clean, healthy and sustainable environment",
    "SR Extreme Poverty": "on extreme poverty and human rights",
    "SR Freedom of Assembly and Association": "on the rights to freedom of peaceful assembly and of association",
    "SR Freedom of Expression": "on the promotion and protection of the right to freedom of opinion and expression",
    "SR Health": "on the right of everyone to the enjoyment of the highest attainable standard of physical and mental health",
    "SR Human Rights Defenders": "on the situation of human rights defenders",
    "SR Internally Displaced Persons": "on the human rights of internally displaced persons",
    "SR Racism": "on contemporary forms of racism, racial discrimination, xenophobia and related intolerance",
    "SR Sale of Children": "on the sale, sexual exploitation and sexual abuse of children",
    "SR Torture": "on torture and other cruel, inhuman or degrading treatment or punishment",
    "SR Toxics and Human Rights": "on the implications for human rights of the environmentally sound management and disposal of hazardous substances and wastes",
    "SR Truth Justice and Reparation": "on the promotion of truth, justice, reparation and guarantees of non-recurrence",
    "SR Unilateral Coercive Measures": "on the negative impact of unilateral coercive measures on the enjoyment of human rights",
    "SR Violence against Women": "on violence against women and girls, its causes and consequences",
    "SR Water and Sanitation": "on the human rights to safe drinking water and sanitation",
    "WG African Descent": "of Experts on People of African Descent",
    "WG Business and Human Rights": "on the issue of human rights and transnational corporations and other business enterprises",
    "WG Enforced Disappearances": "on Enforced or Involuntary Disappearances",
    "WG Mercenaries": "on the use of mercenaries as a means of violating human rights and impeding the exercise of the right of peoples to self-determination",
    "WG Peasants": "on the rights of peasants and other people working in rural areas",
    "IE International Order": "on the promotion of a democratic and equitable international order",
    "SR Contemporary Slavery": "on contemporary forms of slavery, including its causes and consequences",
    "SR Leprosy": "on the elimination of discrimination against persons affected by leprosy and their family members",
    "SR Trafficking": "on trafficking in persons, especially women and children",
}
FORUM = (("A/HRC/", "Human Rights Council"), ("E/CN.4/Sub.2/", "Sub-Commission"), ("E/CN.4/", "Commission on Human Rights"), ("A/", "General Assembly"))


def body_path(body) -> str:
    """“committee/crc/” for a committee, “mandate/torture/” for “SR Torture”."""
    if body in COMMITTEE:
        return f"committee/{body.lower()}/"
    return f"mandate/{re.sub(r'[^a-z0-9]+', '-', body[3:].lower()).strip('-')}/"


def years(ds) -> str:
    a, b = min(d["year"] for d in ds), max(d["year"] for d in ds)
    return str(a) if a == b else f"{a}–{b}"


def comment_item(d, committee) -> str:
    joint = [COMMITTEE[c][0] for c in d.get("committees") or [] if c != committee]
    facts = [d["signature"], d["adoptionDate"]] + [f"joint with the {c}" for c in joint]
    replaced = f"<span>Replaced by {esc(d['supersededBy'])}</span>" if d.get("status") == "superseded" and d.get("supersededBy") else ""
    return f'<li><a href="../../d/{esc(d["docId"])}/">{esc(gc_title(d).removesuffix(f" ({COMMITTEE[committee][2]})"))}</a><span>{esc(" · ".join(facts))}</span>{replaced}</li>'


def committee_page(c, comments, decisions) -> tuple[str, str]:
    name, treaty = COMMITTEE[c][0], COMMITTEE[c][2]
    kind = "General Recommendations" if c in ("CEDAW", "CERD") else "General Comments"
    number = lambda d: int((re.search(rf"{c}/C/G[CR]/(\d+)", d["signature"]) or re.search(r"No\. ?0?(\d+)", gc_title(d)) or [0, 0])[1])
    comments = sorted(comments, key=lambda d: (number(d), d["year"]), reverse=True)
    parts = [f"<h1>{esc(name)}: {kind}</h1>",
             f"<p>{kind} present the interpretation of a treaty by the committee that monitors it. UNHRDB holds {plural(len(comments), kind[:-1])} of the {esc(name)} ({treaty}), adopted {span(comments)}, with full texts.</p>",
             f'<p><a href="{SITE}?scope=gc&amp;tb={c}">Search the text of these documents in UNHRDB</a></p>',
             f'<ol class="cases">{"".join(comment_item(d, c) for d in comments)}</ol>']
    if decisions:
        parts.append(f"<h2>Decisions on individual complaints</h2>\n<p>UNHRDB also holds {plural(len(decisions), 'decision')} of the Committee on individual complaints. "
                     f'They can be <a href="{SITE}?scope=jur&amp;tb={c}">searched by text, outcome and year</a>, or read <a href="../../country/">by State</a>.</p>')
    title = f"{'SPT' if c == 'CAT-OP' else c} {kind}: full list and texts | {name}"
    desc = f"{plural(len(comments), kind[:-1])} of the {name} ({treaty}), {years(comments)}, with dates, UN symbols and full texts by paragraph."
    return list_shell(body_path(c), title, clip(desc, 300), "\n".join(parts), name), name


def report_item(d) -> str:
    forum = next(f for s, f in FORUM if d["signature"].startswith(s))
    return f'<li><a href="../../d/{esc(d["docId"])}/">{esc(clip(d["name"], 200))}</a><span>{esc(d["signature"])} · {d["year"]} · {forum}</span></li>'


def mandate_page(label, reports) -> tuple[str, str]:
    reports = sorted(reports, key=lambda d: (d["year"], d["signature"].startswith("A/") and not d["signature"].startswith("A/HRC/"), d["docId"]), reverse=True)
    name = mandate_name(reports[0])
    office = name.split(" on ")[0]
    full = f"{office} {MANDATE_FULL[label]}" if label in MANDATE_FULL else name
    parts = [f"<h1>{esc(name)}: reports</h1>",
             f"<p>UNHRDB holds {plural(len(reports), 'report')} of the {esc(full)}, issued {span(reports)}, with full texts. Reports on country visits can be searched in "
             '<a href="https://lszoszk.github.io/humanrights/">Human Rights Law Search</a>.</p>',
             f'<p><a href="{SITE}?scope=sp&amp;tb={quote(label)}">Search the text of these reports in UNHRDB</a></p>']
    by = defaultdict(list)
    for d in reports:
        by[d.get("mandate") or ""].append(d)
    holders = dict(sorted(by.items(), key=lambda x: (x[1][0]["year"], x[1][-1]["year"]), reverse=True))   # the latest first
    for holder, ds in holders.items():
        if len(holders) > 1:
            parts.append(f"<h2>{esc(holder)}, {years(ds)}</h2>")
        former = [d for d in ds if mandate_name(d).split(" on ")[0] != office]
        if former:
            parts.append(f'<p class="meta">{esc(mandate_name(former[0]).split(" on ")[0])} until {former[0]["year"]}</p>')
        parts.append(f'<ol class="cases">{"".join(map(report_item, ds))}</ol>')
    people = [h for h in holders if h not in ("", "Working Group")]
    title = f"{name}: {plural(len(reports), 'report')}, {years(reports)}"
    desc = f"{plural(len(reports), 'report')} of the UN {name} ({years(reports)}) with full texts" + (f", by {', '.join(people)}." if people else ".")
    return list_shell(body_path(label), title, clip(desc, 300), "\n".join(parts), name), name


def span(ds) -> str:
    return f"{'between' if '–' in years(ds) else 'in'} {years(ds).replace('–', ' and ')}"


def body_pages(docs, have) -> dict:
    """Address → (page, date) for every committee and mandate, and for their two indexes."""
    comments, decisions, reports = defaultdict(list), defaultdict(list), defaultdict(list)
    for d in (docs[i] for i in have):
        if d.get("type") == "jur":
            decisions[d["committee"]] += [d] if is_decision(d) else []
        elif d.get("type") == "sp":
            reports[d["committee"]].append(d)
        else:
            for c in {d["committee"], *(d.get("committees") or [])}:
                comments[c].append(d)
    changed = lambda ds: max([PAGES_CHANGED] + [d.get("firstAddedAt") or "" for d in ds])
    made = {c: (committee_page(c, ds, decisions[c]), ds) for c, ds in comments.items()}
    made |= {m: (mandate_page(m, ds), ds) for m, ds in reports.items()}
    pages = {body_path(b): (page, changed(ds)) for b, ((page, _), ds) in made.items()}
    if len(pages) != len(made):
        raise SystemExit("two mandates share one address")

    def index(folder, title, desc, intro):
        rows = sorted((name, body_path(b).split("/")[1], len(ds)) for b, ((_, name), ds) in made.items() if body_path(b).startswith(folder))
        items = "".join(f'<li><a href="{slug}/">{esc(name)}</a> <span>{n}</span></li>' for name, slug, n in rows)
        return (list_shell(folder, title, desc, f'<h1>{title.split(" | ")[0]}</h1>\n<p>{intro}</p>\n<ul class="az wide">{items}</ul>'),
                max(date for path, (_, date) in pages.items() if path.startswith(folder)))

    n_gc, n_sp = len({d["docId"] for ds in comments.values() for d in ds}), sum(map(len, reports.values()))
    return {
        "committee/": index("committee/", "UN General Comments and Recommendations by committee | UNHRDB",
                            f"{n_gc} General Comments and General Recommendations of {len(comments)} UN treaty bodies, listed by committee, with full texts.",
                            f"UNHRDB holds {n_gc} General Comments and General Recommendations of {len(comments)} UN treaty bodies. Joint documents are listed under both committees."),
        "mandate/": index("mandate/", "Reports of UN Special Procedures by mandate | UNHRDB",
                          f"{n_sp:,} reports of UN Special Rapporteurs, Independent Experts and Working Groups, listed by mandate and mandate holder, with full texts.",
                          f"UNHRDB holds {n_sp:,} reports of {len(reports)} thematic mandates of the Special Procedures of the Human Rights Council (Special Rapporteurs, Independent Experts and Working Groups)."),
        **pages}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--doc", action="append")
    ap.add_argument("--markdown", action="store_true", help="also write a .md twin per document")
    args = ap.parse_args()
    out = Path(args.out) / "d"
    out.mkdir(parents=True, exist_ok=True)
    docs, paras, cites = load_corpus()
    targets = args.doc or [d for d in docs if paras.get(d)]
    sizes = {"html": 0, "md": 0, "html_gz": 0}
    for doc_id in targets:
        page, md = render(docs[doc_id], paras[doc_id], cites, docs)
        (out / doc_id).mkdir(exist_ok=True)
        (out / doc_id / "index.html").write_text(page, encoding="utf-8")
        if args.markdown:
            (out / f"{doc_id}.md").write_text(md, encoding="utf-8")
        sizes["html"] += len(page.encode())
        sizes["md"] += len(md.encode())
        sizes["html_gz"] += len(gzip.compress(page.encode(), 6))
    # A merged duplicate's old page forwards to the record that absorbed it.
    for doc_id in targets:
        for alt in docs[doc_id].get("alternativeIds") or []:
            if alt in docs:
                continue
            url = f"{SITE}d/{doc_id}/"
            (out / alt).mkdir(exist_ok=True)
            (out / alt / "index.html").write_text(
                f'<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Moved</title>'
                f'<link rel="canonical" href="{url}"><meta name="robots" content="noindex">'
                f'<meta http-equiv="refresh" content="0; url={url}"></head>'
                f'<body><p>This record was merged into <a href="{url}">{esc(doc_id)}</a>.</p></body></html>\n',
                encoding="utf-8")
    (out / "static.css").write_text(CSS, encoding="utf-8")
    (out / "index.html").write_text(index_page(docs, targets), encoding="utf-8")
    have = [i for i in docs if paras.get(i)]
    lists = {**state_pages(docs, have), **body_pages(docs, have)}
    for path, (page, _) in lists.items():
        (Path(args.out) / path).mkdir(parents=True, exist_ok=True)
        (Path(args.out) / path / "index.html").write_text(page, encoding="utf-8")
    es_path = DOCS / "corpus.es.json"
    es = {p["id"]: p for p in json.load(open(es_path))} if es_path.exists() else {}
    es_targets = [i for i in targets if es and has_es(docs[i])]
    es_out = Path(args.out) / "es" / "d"
    for doc_id in es_targets:
        dv, pv = spanish_view(docs[doc_id], paras[doc_id], es)
        page, _ = render(dv, pv, cites, docs, lang="es")
        (es_out / doc_id).mkdir(parents=True, exist_ok=True)
        (es_out / doc_id / "index.html").write_text(page, encoding="utf-8")
    if es_targets:
        (es_out / "static.css").write_text(CSS, encoding="utf-8")
    sm = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    mod = lambda i: max(PAGES_CHANGED, docs[i].get("firstAddedAt") or "")
    sm += [f"  <url><loc>{SITE}d/{i}/</loc><lastmod>{mod(i)}</lastmod></url>" for i in targets]
    sm += [f"  <url><loc>{SITE}es/d/{i}/</loc><lastmod>{mod(i)}</lastmod></url>" for i in es_targets]
    sm += [f"  <url><loc>{SITE}{path}</loc><lastmod>{date}</lastmod></url>" for path, (_, date) in lists.items()]
    sm.append("</urlset>")
    (Path(args.out) / "sitemap-docs.xml").write_text("\n".join(sm) + "\n", encoding="utf-8")
    mb = lambda b: f"{b / 1e6:.1f} MB"
    print(f"{len(targets)} documents ({len(es_targets)} also in Spanish) · HTML {mb(sizes['html'])} (gzip {mb(sizes['html_gz'])})"
          + (f" · Markdown {mb(sizes['md'])}" if args.markdown else ""))
    if not args.doc and len(targets) != sum(1 for d in docs if paras.get(d)):
        raise SystemExit("not every document with paragraphs got a page")


if __name__ == "__main__":
    main()

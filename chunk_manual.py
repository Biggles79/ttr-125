"""
Chunk the Yamaha TT-R125 service manual into JSON for the RAG app.

Manual is clean single-column English text - simpler than the 998 manual.
"""
import json
import re
import gc
import pdfplumber

PDF_PATH = "/mnt/user-data/uploads/62ba0d.pdf"
OUTPUT_PATH = "/home/claude/ttr125_chunks.json"

CHUNK_SIZE = 2000
CHUNK_OVERLAP = 300
PAGES_PER_CHUNK = 2
BATCH_SIZE = 50


def clean_text(text: str) -> str:
    """Strip control chars and normalize whitespace."""
    lines = text.split("\n")
    cleaned_lines = []
    for line in lines:
        # Strip non-printable control chars but keep normal punctuation
        line = "".join(c for c in line if c.isprintable() or c in "\t ")
        # Drop manualslib footer if present
        if "manualslib" in line.lower() and len(line.strip()) < 80:
            continue
        if line.strip():
            cleaned_lines.append(line.rstrip())
    return "\n".join(cleaned_lines)


def get_page_texts():
    with pdfplumber.open(PDF_PATH) as pdf:
        total = len(pdf.pages)
        print(f"Processing {total} pages in batches of {BATCH_SIZE}...")
        for batch_start in range(0, total, BATCH_SIZE):
            batch_end = min(batch_start + BATCH_SIZE, total)
            for i in range(batch_start, batch_end):
                page = pdf.pages[i]
                page_num = i + 1
                try:
                    text = page.extract_text() or ""
                    cleaned = clean_text(text)
                    if cleaned.strip():
                        yield page_num, cleaned
                except Exception as e:
                    print(f"  Page {page_num}: error {e}")
                page.flush_cache()
            print(f"  ...processed through page {batch_end}")
            gc.collect()


def main():
    page_texts = dict(get_page_texts())
    print(f"Extracted text from {len(page_texts)} pages")
    
    chunks = []
    chunk_id = 0
    sorted_pages = sorted(page_texts.keys())
    
    i = 0
    while i < len(sorted_pages):
        group = sorted_pages[i:i + PAGES_PER_CHUNK]
        if not group: break
        combined = "\n\n".join(f"[Page {p}]\n{page_texts[p]}" for p in group)
        page_range = f"{group[0]}-{group[-1]}" if len(group) > 1 else str(group[0])
        
        if len(combined) <= CHUNK_SIZE * 1.5:
            chunks.append({"id": chunk_id, "pages": page_range, "text": combined})
            chunk_id += 1
        else:
            start = 0
            while start < len(combined):
                end = start + CHUNK_SIZE
                if end < len(combined):
                    nearby_break = combined.rfind("\n\n", start, end)
                    if nearby_break > start + CHUNK_SIZE // 2:
                        end = nearby_break
                chunk_text = combined[start:end].strip()
                if chunk_text:
                    chunks.append({"id": chunk_id, "pages": page_range, "text": chunk_text})
                    chunk_id += 1
                start = end - CHUNK_OVERLAP
                if start <= 0 or end >= len(combined): break
        i += PAGES_PER_CHUNK
    
    print(f"Created {len(chunks)} chunks")
    total_chars = sum(len(c["text"]) for c in chunks)
    print(f"Total: {total_chars:,} chars, avg {total_chars // len(chunks)} chars/chunk")
    
    # Clean any (cid:N) artifacts
    cid_pattern = re.compile(r'\(cid:\d+\)')
    for c in chunks:
        c['text'] = cid_pattern.sub('', c['text'])
        c['text'] = re.sub(r' {3,}', '  ', c['text'])
        c['text'] = re.sub(r'\n{3,}', '\n\n', c['text'])
    
    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(chunks, f, ensure_ascii=False, indent=2)
    
    import os
    print(f"Wrote {OUTPUT_PATH} ({os.path.getsize(OUTPUT_PATH) / 1024 / 1024:.2f} MB)")


if __name__ == "__main__":
    main()

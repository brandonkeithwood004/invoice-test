from flask import Flask, request, jsonify
from flask_cors import CORS
from pathlib import Path
import os
import json
from datetime import datetime

import pytesseract
from PIL import Image
from openpyxl import Workbook, load_workbook

import pdfplumber

try:
    from openai import OpenAI
except Exception:
    OpenAI = None


app = Flask(__name__)
CORS(app)

UPLOAD_FOLDER = Path("uploads")
UPLOAD_FOLDER.mkdir(exist_ok=True)

DB_PATH = Path("database.xlsx")

pytesseract.pytesseract.tesseract_cmd = r"C:\Program Files\Tesseract-OCR\tesseract.exe"

LLM_MODE = os.getenv("LLM_MODE", "mock").strip().lower()  # mock | openai

client = None
if LLM_MODE == "openai":
    if OpenAI is None:
        raise RuntimeError("openai package not installed. Run: pip install openai")
    api_key = os.getenv("OPENAI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("OPENAI_API_KEY is missing but LLM_MODE=openai")
    client = OpenAI(api_key=api_key)


# ---------------- OCR / PDF TEXT ----------------
def image_to_text(path: Path) -> str:
    img = Image.open(path)
    if img.mode != "RGB":
        img = img.convert("RGB")
    return pytesseract.image_to_string(img).strip()


def pdf_to_text(path: Path) -> str:
    """
    Extract text from a TEXT-BASED PDF.
    If the PDF is scanned/image-only, this may return empty string.
    """
    parts = []
    with pdfplumber.open(path) as pdf:
        for page in pdf.pages:
            t = page.extract_text() or ""
            if t.strip():
                parts.append(t)
    return "\n\n".join(parts).strip()


def file_to_text(path: Path) -> str:
    ext = path.suffix.lower()
    if ext == ".pdf":
        return pdf_to_text(path)
    return image_to_text(path)


ALLOWED_EXTS = [".pdf", ".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff"]


# ---------------- LLM Extraction ----------------
def _base_schema() -> dict:
    return {
        "salesOrderHeader": {
            "SalesOrderNumber": None,
            "OrderDate": None,
            "DueDate": None,
            "ShipDate": None,
            "CustomerName": None,
            "BillToAddress": None,
            "ShipToAddress": None,
            "SubTotal": None,
            "TaxAmt": None,
            "Freight": None,
            "TotalDue": None,
            "Currency": "USD",
            "PaymentTerms": None,
            "VendorName": None,
        },
        "salesOrderDetails": [],
    }


def mock_extract_invoice(raw_text: str) -> dict:
    """
    Mock extraction for interviews/demos with no API quota.
    Returns consistent structured data + a couple line items.
    """
    data = _base_schema()
    data["salesOrderHeader"].update(
        {
            "SalesOrderNumber": f"SO-{datetime.now().strftime('%Y%m%d%H%M%S')}",
            "OrderDate": datetime.now().strftime("%Y-%m-%d"),
            "DueDate": None,
            "ShipDate": None,
            "CustomerName": "Contoso Retail",
            "BillToAddress": "123 Main St, Dallas, TX 75201",
            "ShipToAddress": "123 Main St, Dallas, TX 75201",
            "SubTotal": 199.98,
            "TaxAmt": 16.50,
            "Freight": 7.99,
            "TotalDue": 224.47,
            "Currency": "USD",
            "PaymentTerms": "NET 30",
            "VendorName": "Fabrikam Supplies",
        }
    )

    data["salesOrderDetails"] = [
        {
            "LineNumber": 1,
            "ProductName": "Widget A",
            "ProductNumber": "WA-100",
            "OrderQty": 2,
            "UnitPrice": 49.99,
            "UnitPriceDiscount": 0.0,
            "LineTotal": 99.98,
        },
        {
            "LineNumber": 2,
            "ProductName": "Widget B",
            "ProductNumber": "WB-200",
            "OrderQty": 1,
            "UnitPrice": 100.00,
            "UnitPriceDiscount": 0.0,
            "LineTotal": 100.00,
        },
    ]
    return data


def openai_extract_invoice(raw_text: str) -> dict:
    schema = _base_schema()

    prompt = f"""
Return ONLY valid JSON. No markdown. No explanations.

Follow this JSON shape exactly (same keys):
{json.dumps(schema, indent=2)}

Rules:
- If missing/unclear, use null.
- Dates => YYYY-MM-DD when possible.
- Money => numbers only (no $ signs, no commas).
- salesOrderDetails: one object per line item found (LineNumber starting at 1).

Map labels flexibly:
Invoice # / Order # -> SalesOrderNumber
Invoice Date -> OrderDate
Bill To -> BillToAddress
Ship To -> ShipToAddress
Subtotal/Tax/Shipping/Total -> SubTotal/TaxAmt/Freight/TotalDue

TEXT:
\"\"\"{raw_text[:12000]}\"\"\"
""".strip()

    resp = client.chat.completions.create(
        model="gpt-4o-mini",
        temperature=0,
        messages=[
            {"role": "system", "content": "Extract invoice fields and output strict JSON only."},
            {"role": "user", "content": prompt},
        ],
    )

    content = resp.choices[0].message.content.strip()
    return json.loads(content)


def llm_extract_invoice(raw_text: str) -> dict:
    if LLM_MODE == "openai":
        return openai_extract_invoice(raw_text)
    return mock_extract_invoice(raw_text)


# ---------------- Excel “DB” helpers ----------------
HEADER_SHEET = "SalesOrderHeader"
DETAIL_SHEET = "SalesOrderDetail"

# EXACT columns you specified
HEADER_COLUMNS = [
    "SalesOrderNumber",
    "OrderDate",
    "DueDate",
    "ShipDate",
    "CustomerName",
    "BillToAddress",
    "ShipToAddress",
    "SubTotal",
    "TaxAmt",
    "Freight",
    "TotalDue",
    "Currency",
    "PaymentTerms",
    "VendorName",
    "SourceFile",
]

DETAIL_COLUMNS = [
    "SalesOrderNumber",
    "LineNumber",
    "ProductName",
    "ProductNumber",
    "OrderQty",
    "UnitPrice",
    "UnitPriceDiscount",
    "LineTotal",
]


def ensure_db():
    """
    If database.xlsx exists, do nothing.
    If missing, create it with the required sheets/headers.
    """
    if DB_PATH.exists():
        return

    wb = Workbook()
    ws_header = wb.active
    ws_header.title = HEADER_SHEET
    ws_header.append(HEADER_COLUMNS)

    ws_detail = wb.create_sheet(DETAIL_SHEET)
    ws_detail.append(DETAIL_COLUMNS)

    wb.save(DB_PATH)


def build_col_index(ws):
    """
    Returns dict: header_name -> column_index (1-based) from row 1
    """
    col_index = {}
    for c in range(1, ws.max_column + 1):
        v = ws.cell(row=1, column=c).value
        if v is None:
            continue
        col_index[str(v).strip()] = c
    return col_index


def append_dict_row(ws, col_index: dict, row_num: int, data: dict):
    """
    Writes keys from `data` into the columns that exist in the sheet header row.
    Unknown keys are ignored safely.
    """
    for k, v in (data or {}).items():
        if k in col_index:
            ws.cell(row=row_num, column=col_index[k]).value = v


def append_to_db(extracted: dict, source_filename: str):
    ensure_db()
    wb = load_workbook(DB_PATH)

    if HEADER_SHEET not in wb.sheetnames:
        raise RuntimeError(f"Sheet missing: {HEADER_SHEET}")
    if DETAIL_SHEET not in wb.sheetnames:
        raise RuntimeError(f"Sheet missing: {DETAIL_SHEET}")

    ws_header = wb[HEADER_SHEET]
    ws_detail = wb[DETAIL_SHEET]

    header_cols = build_col_index(ws_header)
    detail_cols = build_col_index(ws_detail)

    h = extracted.get("salesOrderHeader", {}) or {}
    d = extracted.get("salesOrderDetails", []) or []

    # Ensure SourceFile is written on header tab
    h = dict(h)
    h["SourceFile"] = source_filename

    sales_order_number = h.get("SalesOrderNumber")
    if not sales_order_number:
        sales_order_number = f"SO-{datetime.now().strftime('%Y%m%d%H%M%S')}"
        h["SalesOrderNumber"] = sales_order_number

    # Append header row
    new_row_h = ws_header.max_row + 1
    append_dict_row(ws_header, header_cols, new_row_h, h)

    # Append detail rows
    for item in d:
        item = dict(item or {})
        item["SalesOrderNumber"] = sales_order_number
        new_row_d = ws_detail.max_row + 1
        append_dict_row(ws_detail, detail_cols, new_row_d, item)

    wb.save(DB_PATH)


def preview_db(limit: int = 10):
    ensure_db()
    wb = load_workbook(DB_PATH)
    ws_header = wb[HEADER_SHEET]
    ws_detail = wb[DETAIL_SHEET]

    def rows_to_dicts(ws, limit_):
        headers = [ws.cell(row=1, column=c).value for c in range(1, ws.max_column + 1)]
        headers = [str(h).strip() if h is not None else f"col{idx+1}" for idx, h in enumerate(headers)]

        out = []
        for i, row in enumerate(ws.iter_rows(min_row=2, values_only=True), start=1):
            if i > limit_:
                break
            out.append({headers[j]: row[j] for j in range(len(headers))})
        return out

    return {
        "headers": rows_to_dicts(ws_header, limit),
        "details": rows_to_dicts(ws_detail, limit),
    }


# ---------------- Routes ----------------
@app.get("/health")
def health():
    return {"ok": True, "llm_mode": LLM_MODE}


@app.post("/api/upload")
def upload():
    if "file" not in request.files:
        return jsonify({"error": "No file uploaded"}), 400

    file = request.files["file"]
    save_path = UPLOAD_FOLDER / file.filename
    file.save(save_path)

    return jsonify(
        {
            "message": "Uploaded successfully",
            "filename": file.filename,
            "size_bytes": save_path.stat().st_size,
        }
    )


@app.get("/api/extract/<path:filename>")
def extract(filename):
    file_path = UPLOAD_FOLDER / filename
    if not file_path.exists():
        return jsonify({"error": "File not found"}), 404

    ext = file_path.suffix.lower()
    if ext not in ALLOWED_EXTS:
        return jsonify({"error": f"Unsupported file type: {ext}. Use PDF or image files."}), 400

    try:
        raw_text = file_to_text(file_path)

        if not raw_text:
            return jsonify(
                {
                    "error": "No text extracted",
                    "detail": "This PDF may be scanned (image-only). Convert to PNG/JPG or add pdf->image OCR support.",
                }
            ), 400

        extracted = llm_extract_invoice(raw_text)
        return jsonify(
            {
                "filename": filename,
                "llm_mode": LLM_MODE,
                "preview_text": raw_text[:1200],
                "extracted": extracted,
            }
        )
    except Exception as e:
        return jsonify({"error": "Extraction failed", "detail": str(e)}), 400


@app.post("/api/save")
def save_payload():
    """
    Save what the frontend sends (edited data).
    Expected JSON:
    {
      "filename": "...",
      "extracted": { "salesOrderHeader": {...}, "salesOrderDetails": [...] }
    }
    """
    body = request.get_json(silent=True)

    if not body:
        return jsonify(
            {
                "error": "No JSON body received by Flask",
                "hint": "Send Content-Type: application/json and a valid JSON body",
                "content_type": request.headers.get("Content-Type"),
            }
        ), 400

    filename = body.get("filename")
    extracted = body.get("extracted")

    if not filename:
        return jsonify({"error": "Missing filename"}), 400
    if not extracted:
        return jsonify({"error": "Missing extracted"}), 400
    if not extracted.get("salesOrderHeader"):
        return jsonify({"error": "Missing extracted.salesOrderHeader"}), 400
    if not isinstance(extracted.get("salesOrderDetails", []), list):
        return jsonify({"error": "extracted.salesOrderDetails must be a list"}), 400

    try:
        append_to_db(extracted, filename)
        return jsonify(
            {
                "message": "Saved to Excel",
                "db_file": str(DB_PATH),
                "salesOrderNumber": extracted.get("salesOrderHeader", {}).get("SalesOrderNumber"),
            }
        )
    except Exception as e:
        return jsonify({"error": "Excel write failed", "detail": str(e)}), 400


@app.post("/api/save/<path:filename>")
def save(filename):
    """
    Re-extract + save to Excel (no UI edits).
    """
    file_path = UPLOAD_FOLDER / filename
    if not file_path.exists():
        return jsonify({"error": "File not found"}), 404

    ext = file_path.suffix.lower()
    if ext not in ALLOWED_EXTS:
        return jsonify({"error": f"Unsupported file type: {ext}. Use PDF or image files."}), 400

    try:
        raw_text = file_to_text(file_path)

        if not raw_text:
            return jsonify(
                {
                    "error": "No text extracted",
                    "detail": "This PDF may be scanned (image-only). Convert to PNG/JPG or add pdf->image OCR support.",
                }
            ), 400

        extracted = llm_extract_invoice(raw_text)
        append_to_db(extracted, filename)
        return jsonify(
            {
                "message": "Saved to Excel",
                "db_file": str(DB_PATH),
                "salesOrderNumber": extracted.get("salesOrderHeader", {}).get("SalesOrderNumber"),
            }
        )
    except Exception as e:
        return jsonify({"error": "Save failed", "detail": str(e)}), 400


@app.get("/api/db/preview")
def db_preview():
    try:
        return jsonify(preview_db(limit=10))
    except Exception as e:
        return jsonify({"error": "Preview failed", "detail": str(e)}), 400


if __name__ == "__main__":
    ensure_db()
    app.run(port=5000, debug=True)

"use client";

import { useMemo, useState } from "react";

type SalesOrderHeader = {
  SalesOrderNumber: string | null;
  OrderDate: string | null;
  DueDate: string | null;
  ShipDate: string | null;
  CustomerName: string | null;
  BillToAddress: string | null;
  ShipToAddress: string | null;
  SubTotal: number | null;
  TaxAmt: number | null;
  Freight: number | null;
  TotalDue: number | null;
  Currency: string | null;
  PaymentTerms: string | null;
  VendorName: string | null;
};

type SalesOrderDetail = {
  LineNumber: number;
  ProductName: string | null;
  ProductNumber: string | null;
  OrderQty: number | null;
  UnitPrice: number | null;
  UnitPriceDiscount: number | null;
  LineTotal: number | null;
};

const FLASK_BASE = "http://localhost:5000"; // direct-to-backend avoids Next upload proxy issues

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [uploadedFilename, setUploadedFilename] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [llmMode, setLlmMode] = useState<string | null>(null);

  // Before
  const [rawPreview, setRawPreview] = useState<string>("(OCR preview will show here)");

  // After
  const [header, setHeader] = useState<SalesOrderHeader | null>(null);
  const [details, setDetails] = useState<SalesOrderDetail[]>([]);

  const canExtract = useMemo(() => Boolean(uploadedFilename && !loading), [uploadedFilename, loading]);

  async function handleUpload() {
    if (!file) return;

    setLoading(true);
    try {
      const fd = new FormData();
      // MUST be "file" because Flask expects request.files["file"]
      fd.append("file", file, file.name);

      // Upload directly to Flask (reliable). You already have CORS enabled in Flask.
      const resp = await fetch(`${FLASK_BASE}/api/upload`, {
        method: "POST",
        body: fd,
      });

      const data = await resp.json();
      if (!resp.ok) throw new Error(data?.error || "Upload failed");

      setUploadedFilename(data.filename);
    } catch (e: any) {
      alert(e.message || "Upload failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleExtract() {
    if (!uploadedFilename) return;

    setLoading(true);
    try {
      // Call Flask extract directly (simple + consistent)
      const resp = await fetch(`${FLASK_BASE}/api/extract/${encodeURIComponent(uploadedFilename)}`);
      const data = await resp.json();

      if (!resp.ok) throw new Error(data?.error || "Extract failed");

      setLlmMode(data.llm_mode ?? data.mode ?? "unknown");

      // Support multiple backend field names:
      setRawPreview(
        data.preview_text ??
          data.ocr_preview ??
          data.preview ??
          data.raw_text ??
          "(No OCR preview returned)"
      );

      setHeader(data.extracted?.salesOrderHeader ?? null);
      setDetails(data.extracted?.salesOrderDetails ?? []);
    } catch (e: any) {
      alert(e.message || "Extract failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleSave() {
    if (!uploadedFilename || !header) return;

    setLoading(true);
    try {
      const payload = {
        filename: uploadedFilename,
        extracted: {
          salesOrderHeader: header,
          salesOrderDetails: details,
        },
      };

      // Keep save going through Next proxy you already fixed (pages/api/save.ts)
      // If you prefer direct-to-Flask, change to: `${FLASK_BASE}/api/save`
      const resp = await fetch("/api/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await resp.json();
      if (!resp.ok) throw new Error(data?.error || "Save failed");

      const so =
        data?.saved?.SalesOrderNumber ||
        data?.result?.SalesOrderNumber ||
        data?.salesOrderNumber ||
        header.SalesOrderNumber ||
        "OK";

      alert(`Saved to Excel! SalesOrderNumber: ${so}`);
    } catch (e: any) {
      alert(e.message || "Save failed");
    } finally {
      setLoading(false);
    }
  }

  function updateHeaderField<K extends keyof SalesOrderHeader>(key: K, value: string) {
    if (!header) return;
    const numericFields = new Set(["SubTotal", "TaxAmt", "Freight", "TotalDue"]);
    const next: any = { ...header };

    if (numericFields.has(String(key))) {
      next[key] = value.trim() === "" ? null : Number(value);
    } else {
      next[key] = value.trim() === "" ? null : value;
    }
    setHeader(next);
  }

  function updateDetail(i: number, key: keyof SalesOrderDetail, value: string) {
    const next = [...details];
    const numericFields = new Set(["LineNumber", "OrderQty", "UnitPrice", "UnitPriceDiscount", "LineTotal"]);

    const row: any = { ...next[i] };
    if (numericFields.has(String(key))) {
      row[key] = value.trim() === "" ? null : Number(value);
    } else {
      row[key] = value.trim() === "" ? null : value;
    }
    next[i] = row;
    setDetails(next);
  }

  return (
    <main style={{ maxWidth: 1100, margin: "32px auto", padding: 16, fontFamily: "system-ui" }}>
      <h1 style={{ fontSize: 28, marginBottom: 8 }}>Invoice Extractor (Mock LLM Demo)</h1>
      <p style={{ marginTop: 0, color: "#555" }}>
        Upload → OCR → structured extraction → edit fields → save to Excel (LLM mode: {llmMode ?? "—"})
      </p>

      <section style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 16, flexWrap: "wrap" }}>
        <input
          type="file"
          accept=".png,.jpg,.jpeg,.bmp,.tif,.tiff"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <button onClick={handleUpload} disabled={!file || loading}>
          {loading ? "Working..." : "Upload"}
        </button>
        <button onClick={handleExtract} disabled={!canExtract}>
          {loading ? "Working..." : "Extract"}
        </button>
        <button onClick={handleSave} disabled={!header || loading}>
          {loading ? "Working..." : "Save to Excel"}
        </button>

        {uploadedFilename && (
          <span style={{ marginLeft: 8, color: "#333" }}>
            Uploaded: <b>{uploadedFilename}</b>
          </span>
        )}
      </section>

      <section style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        {/* BEFORE */}
        <div style={{ border: "1px solid #ddd", borderRadius: 10, padding: 12 }}>
          <h2 style={{ marginTop: 0 }}>Before (OCR / Raw Text)</h2>
          <pre
            style={{
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              background: "#fafafa",
              border: "1px solid #eee",
              padding: 12,
              borderRadius: 8,
              minHeight: 260,
            }}
          >
            {rawPreview}
          </pre>
        </div>

        {/* AFTER */}
        <div style={{ border: "1px solid #ddd", borderRadius: 10, padding: 12 }}>
          <h2 style={{ marginTop: 0 }}>After (Structured Data)</h2>

          {!header ? (
            <div style={{ color: "#666" }}>Click Extract to populate fields.</div>
          ) : (
            <>
              <h3>SalesOrderHeader</h3>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                {Object.entries(header).map(([k, v]) => (
                  <label key={k} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span style={{ fontSize: 12, color: "#666" }}>{k}</span>
                    <input
                      value={v === null ? "" : String(v)}
                      onChange={(e) => updateHeaderField(k as keyof SalesOrderHeader, e.target.value)}
                      style={{ padding: 8, borderRadius: 8, border: "1px solid #ccc" }}
                    />
                  </label>
                ))}
              </div>

              <h3 style={{ marginTop: 18 }}>SalesOrderDetails</h3>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr>
                      {["LineNumber", "ProductName", "ProductNumber", "OrderQty", "UnitPrice", "UnitPriceDiscount", "LineTotal"].map(
                        (col) => (
                          <th key={col} style={{ textAlign: "left", padding: 8, borderBottom: "1px solid #eee" }}>
                            {col}
                          </th>
                        )
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {details.map((row, i) => (
                      <tr key={i}>
                        {(Object.keys(row) as (keyof SalesOrderDetail)[]).map((key) => (
                          <td key={String(key)} style={{ padding: 6, borderBottom: "1px solid #f3f3f3" }}>
                            <input
                              value={row[key] === null ? "" : String(row[key])}
                              onChange={(e) => updateDetail(i, key, e.target.value)}
                              style={{ padding: 6, borderRadius: 8, border: "1px solid #ccc", width: "100%" }}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                    {details.length === 0 && (
                      <tr>
                        <td colSpan={7} style={{ padding: 10, color: "#666" }}>
                          No line items found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </section>
    </main>
  );
}

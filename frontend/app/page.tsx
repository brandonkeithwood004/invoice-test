"use client";

import { useMemo, useState, useRef } from "react";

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

const FLASK_BASE = "http://localhost:5000"; 

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [uploadedFilename, setUploadedFilename] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [llmMode, setLlmMode] = useState<string | null>(null);

  
  const [rawPreview, setRawPreview] = useState<string>("(OCR preview will show here)");

 
  const [header, setHeader] = useState<SalesOrderHeader | null>(null);
  const [details, setDetails] = useState<SalesOrderDetail[]>([]);

  const canExtract = useMemo(() => Boolean(uploadedFilename && !loading), [uploadedFilename, loading]);

 
  const fileInputRef = useRef<HTMLInputElement | null>(null);

 
  const btnStyle = (variant: "primary" | "secondary" = "primary", disabled = false) => {
    const base: React.CSSProperties = {
      padding: "10px 14px",
      borderRadius: 10,
      fontWeight: 600,
      border: "1px solid",
      cursor: disabled ? "not-allowed" : "pointer",
      opacity: disabled ? 0.6 : 1,
      boxShadow: disabled ? "none" : "0 1px 2px rgba(0,0,0,0.08)",
      transition: "transform 0.05s ease, box-shadow 0.15s ease, opacity 0.15s ease",
    };

    if (variant === "primary") {
      return {
        ...base,
        background: disabled ? "#9ca3af" : "#111827",
        color: "#fff",
        borderColor: "transparent",
      };
    }

    return {
      ...base,
      background: "#fff",
      color: "#111827",
      borderColor: "#d1d5db",
    };
  };

  async function handleUpload() {
    if (!file) return;

    setLoading(true);
    try {
      const fd = new FormData();
     
      fd.append("file", file, file.name);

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
   
      const resp = await fetch(`${FLASK_BASE}/api/extract/${encodeURIComponent(uploadedFilename)}`);
      const data = await resp.json();

      if (!resp.ok) throw new Error(data?.error || "Extract failed");

      setLlmMode(data.llm_mode ?? data.mode ?? "unknown");

      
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
      <h1 style={{ fontSize: 28, marginBottom: 8 }}>Invoice Extractor </h1>
     

      <section style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 16, flexWrap: "wrap" }}>
        {/* Hidden input (same behavior, just not ugly) */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".png,.jpg,.jpeg,.bmp,.tif,.tiff"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          style={{ display: "none" }}
        />

        {/* Button that triggers file picker */}
        <button
          type="button"
          style={btnStyle("secondary", loading)}
          disabled={loading}
          onClick={() => fileInputRef.current?.click()}
        >
          Choose file
        </button>

        {/* Show chosen file name */}
        <span style={{ color: file ? "#111" : "#666", fontSize: 14 }}>
          {file ? file.name : "No file selected"}
        </span>

        <button onClick={handleUpload} disabled={!file || loading} style={btnStyle("primary", !file || loading)}>
          {loading ? "Working..." : "Upload"}
        </button>

        <button onClick={handleExtract} disabled={!canExtract} style={btnStyle("primary", !canExtract)}>
          {loading ? "Working..." : "Extract"}
        </button>

        <button onClick={handleSave} disabled={!header || loading} style={btnStyle("secondary", !header || loading)}>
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

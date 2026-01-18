import type { NextApiRequest, NextApiResponse } from "next";
import formidable, { type File as FormidableFile } from "formidable";
import fs from "fs";
import FormData from "form-data";

export const config = {
  api: { bodyParser: false },
};

function pickFirstFile(files: formidable.Files): FormidableFile | null {
  // Try common keys first
  const preferredKeys = ["file", "files", "upload"];
  for (const k of preferredKeys) {
    const v: any = (files as any)[k];
    if (v) return Array.isArray(v) ? v[0] : v;
  }

  // Otherwise pick the first key present
  const keys = Object.keys(files || {});
  if (keys.length === 0) return null;

  const first: any = (files as any)[keys[0]];
  return Array.isArray(first) ? first[0] : first;
}

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  // IMPORTANT: keepExtensions + allowEmptyFiles false helps Formidable behave consistently
  const form = formidable({
    multiples: false,
    keepExtensions: true,
    allowEmptyFiles: false,
    minFileSize: 1,
  });

  form.parse(req, async (err, fields, files) => {
    try {
      if (err) {
        return res.status(400).json({
          error: "Parse failed",
          detail: String(err),
          received: { contentType: req.headers["content-type"] },
        });
      }

      const f = pickFirstFile(files);
      if (!f) {
        return res.status(400).json({
          error: "No file uploaded",
          hint:
            "Frontend must send multipart/form-data. In your browser code, do: const fd=new FormData(); fd.append('file', file); fetch('/api/upload',{method:'POST',body:fd})",
          received: {
            contentType: req.headers["content-type"],
            fileKeys: Object.keys(files || {}),
            fieldKeys: Object.keys(fields || {}),
          },
        });
      }

      // Formidable v3 uses `filepath`; older versions may use `path`
      const filepath = (f as any).filepath || (f as any).path;
      if (!filepath || !fs.existsSync(filepath)) {
        return res.status(400).json({
          error: "Uploaded file path missing",
          received: {
            originalFilename: (f as any).originalFilename,
            mimetype: (f as any).mimetype,
            filepath,
            exists: filepath ? fs.existsSync(filepath) : false,
          },
        });
      }

      const fileBuffer = fs.readFileSync(filepath);

      const fd = new FormData();
      fd.append("file", fileBuffer, {
        filename: (f as any).originalFilename || "upload.bin",
        contentType: (f as any).mimetype || "application/octet-stream",
      });

      const resp = await fetch("http://localhost:5000/api/upload", {
        method: "POST",
        headers: fd.getHeaders() as any,
        body: fd as any,
      });

      const text = await resp.text();
      let data: any;
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }

      return res.status(resp.status).json(data);
    } catch (e: any) {
      return res.status(500).json({
        error: "Upload proxy failed",
        detail: String(e?.message ?? e),
      });
    }
  });
}

import { NextResponse } from "next/server";

export async function POST(req: Request) {
  const { filename } = await req.json();

  const resp = await fetch(
    `http://localhost:5000/api/extract/${encodeURIComponent(filename)}`,
    { method: "GET" }
  );

  const data = await resp.json();
  return NextResponse.json(data, { status: resp.status });
}

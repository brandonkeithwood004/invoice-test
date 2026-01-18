import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);

    if (!body) {
      return NextResponse.json(
        { error: "No JSON body received by Next /api/save" },
        { status: 400 }
      );
    }

    const resp = await fetch("http://localhost:5000/api/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    const text = await resp.text();

    // If Flask returned a 400, pass its message through so we can see it.
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }

    return NextResponse.json(
      {
        forwarded_status: resp.status,
        forwarded_body: data,
      },
      { status: resp.status }
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: "Next /api/save crashed", detail: String(err?.message ?? err) },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json({ ok: true, route: "app/api/save active" });
}

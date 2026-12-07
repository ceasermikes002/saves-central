import { connection } from "next/server";

const backendUrl = process.env.BACKEND_URL ?? "http://localhost:8080";
export async function GET() {
  await connection();
  try {
    const response = await fetch(`${backendUrl}/api/v1/collections`, {
      cache: "no-store",
    });
    const body = await response.text();

    return new Response(body, {
      status: response.status,
      headers: {
        "content-type": response.headers.get("content-type") ?? "application/json",
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Failed to reach the collections backend", error);
    return Response.json(
      { error: "The collections backend is unavailable." },
      { status: 502 },
    );
  }
}

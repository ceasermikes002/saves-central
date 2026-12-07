import { connection } from "next/server";

const backendUrl = process.env.BACKEND_URL ?? "http://localhost:8080";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  const { id } = await context.params;

  try {
    const query = new URL(request.url).searchParams;
    const page = query.get("page") ?? "1";
    const perPage = query.get("per_page") ?? "20";
    const response = await fetch(
      `${backendUrl}/api/v1/collections/${encodeURIComponent(id)}/items?page=${encodeURIComponent(page)}&per_page=${encodeURIComponent(perPage)}`,
      { cache: "no-store" },
    );
    const body = await response.text();

    return new Response(body, {
      status: response.status,
      headers: {
        "content-type": response.headers.get("content-type") ?? "application/json",
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Failed to reach the collection items backend", error);
    return Response.json(
      { error: "The collections backend is unavailable." },
      { status: 502 },
    );
  }
}

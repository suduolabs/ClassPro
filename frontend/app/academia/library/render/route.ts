import { NextResponse } from "next/server";

import { decodeString } from "@/misc/encode";

export async function GET(req: Request) {
	const agent = req.headers.get("user-agent");
	if (
		!agent?.includes("Google AppsViewer;") ||
		!agent?.includes("drive.google.com")
	)
		return new Response("NUH UH", { status: 404 });
	const { searchParams } = new URL(req.url);
	const id = searchParams.get("id");
	// Legit tokens max out at 421 chars (measured over all stored
	// rawUrl/raw tokens); cap well above that to bound BigInt decode cost.
	if (!id || id.length > 4096)
		return new Response("Not Found", { status: 404 });

	let decodedId: string;
	try {
		decodedId = decodeString(id);
	} catch {
		return new Response("Not Found", { status: 404 });
	}

	let url: URL;
	try {
		url = new URL(decodedId);
	} catch {
		return new Response("Not Found", { status: 404 });
	}

	if (url.protocol !== "https:" || url.host !== "raw.githubusercontent.com")
		return new Response("Not Found", { status: 404 });

	return NextResponse.redirect(url, 302);
}

export const runtime = "edge";

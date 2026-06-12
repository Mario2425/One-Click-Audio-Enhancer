import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json(
    {
      status: "not_implemented",
      message: "Audio processing will be connected in the next build step.",
    },
    { status: 501 },
  );
}

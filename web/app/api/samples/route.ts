import { engine } from "@/lib/engine";

export const dynamic = "force-dynamic";

export function GET() {
  return engine("/api/samples");
}

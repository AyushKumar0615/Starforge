// Browser-native download (Blob + temporary object URL + <a download>). One implementation for the whole app:
// this is the JSON/default entry point over the report helper in src/report/output.ts.
import { downloadText } from "../report/output";

export function download(name: string, text: string, type = "application/json") {
  downloadText(name, text, type);
}

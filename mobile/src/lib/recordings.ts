// A finished recording waits on the phone until its notes are written, so a lost connection never loses a meeting.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { File, UploadType } from "expo-file-system";
import { API } from "./env";
import { dayOnPhone } from "./clock";
import { authHeader, NoAnswer, say } from "./api";

export type Recording = { file: string; user: string; ws: string; title: string; guests: string; at: string; seconds: number };
const key = (user: string, ws: string) => `recording:${user}:${ws}`;
const HTTP_OK = 200;
const HTTP_ERROR = 300;

export async function waiting(user: string, ws: string): Promise<Recording | null> {
  const raw = await AsyncStorage.getItem(key(user, ws));
  if (!raw) return null;
  const r = JSON.parse(raw) as Recording;
  return new File(r.file).exists ? r : null;
}
export const keepRecording = (r: Recording) => AsyncStorage.setItem(key(r.user, r.ws), JSON.stringify(r));
export async function dropRecording(r: Recording) {
  const f = new File(r.file);
  if (f.exists) f.delete();
  await AsyncStorage.removeItem(key(r.user, r.ws));
}

/** Sends it for notes, then deletes it from the phone. */
export async function sendRecording(r: Recording, onProgress: (part: number) => void): Promise<{ id: string | null }> {
  const q = new URLSearchParams({ workspaceId: r.ws, title: r.title, date: dayOnPhone(r.at), guests: r.guests });
  const res = await new File(r.file)
    .upload(`${API}/api/meetings/audio?${q}`, {
      httpMethod: "POST",
      uploadType: UploadType.BINARY_CONTENT,
      headers: { "Content-Type": "audio/mp4", ...(await authHeader()) },
      onProgress: (p) => onProgress(p.totalBytes > 0 ? p.bytesSent / p.totalBytes : 0),
    })
    .catch(() => null);
  if (!res) throw new NoAnswer("The connection dropped. Your recording is safe on this phone. Check Meetings for new notes, then try again.");
  const out = (() => {
    try {
      return JSON.parse(res.body) as { error?: string; id?: string };
    } catch {
      return {};
    }
  })();
  if (res.status < HTTP_OK || res.status >= HTTP_ERROR) throw new Error(say(out.error, "Telos couldn't write notes for this recording. Try again."));
  await dropRecording(r);
  return { id: out.id ?? null };
}

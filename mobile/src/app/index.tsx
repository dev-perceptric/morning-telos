import { Redirect } from "expo-router";
import { useApp } from "@/lib/app";

export default function Index() {
  const { session, ws, agreed } = useApp();
  return <Redirect href={!session ? "/sign-in" : !ws ? "/business" : !agreed ? "/privacy" : "/meetings"} />;
}

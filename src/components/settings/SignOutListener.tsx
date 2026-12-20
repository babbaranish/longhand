"use client";
import { useEffect } from "react";
import { onSignOutElsewhere } from "./signed-out";

/** Sends a window open on another tab of this browser back to sign-in when that tab signs out. */
export function SignOutListener() {
  useEffect(() => onSignOutElsewhere(() => window.location.replace("/sign-in")), []);
  return null;
}

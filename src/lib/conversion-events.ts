type Conversion =
  | { event: "homepage_membership_click"; placement: "header" | "hero" | "membership" }
  | { event: "homepage_archive_click"; placement: "header" | "hero" | "featured" }
  | { event: "membership_checkout_start" };

type AnalyticsWindow = Window & {
  gtag?: (command: "event", name: Conversion["event"], params: Record<string, string>) => void;
};

// Override GA's document defaults per event, without changing the shared tag or consent.
export function reportConversion(conversion: Conversion) {
  try {
    const checkout = conversion.event === "membership_checkout_start";
    (window as AnalyticsWindow).gtag?.("event", conversion.event, {
      page_location: checkout ? "https://www.crimerecordings.com/membership" : "https://www.crimerecordings.com/",
      page_title: checkout ? "Membership | Crime Recordings" : "Crime Recordings",
      page_referrer: "",
      ...("placement" in conversion ? { placement: conversion.placement } : {}),
    });
  } catch {
    // Measurement is optional. Never delay or cancel navigation.
  }
}

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_LINK_PATHS, appleAppSiteAssociation } from "./apple-app-site";

describe("App Link yolları", () => {
  it("Android bildirimindeki (AndroidManifest) otopiyasa.app yollarıyla aynı", () => {
    const manifest = readFileSync(join(process.cwd(), "mobile/android/app/src/main/AndroidManifest.xml"), "utf8");
    const androidPaths = [...manifest.matchAll(/android:host="otopiyasa\.app"\s+android:(path|pathPrefix)="([^"]+)"/g)].map(
      ([, kind, value]) => (kind === "pathPrefix" ? `${value}*` : value)
    );
    expect([...androidPaths].sort()).toEqual([...APP_LINK_PATHS].sort());
  });
});

describe("appleAppSiteAssociation", () => {
  it("uygulama kimliği yoksa dosya yayınlanmaz", () => {
    expect(appleAppSiteAssociation(undefined)).toBeNull();
    expect(appleAppSiteAssociation("   ")).toBeNull();
  });

  it("kimlik varsa Android'deki App Link yollarının aynısını kapsar", () => {
    const body = appleAppSiteAssociation(" ABCDE12345.com.otopiyasa.otopiyasa ");
    expect(body).toEqual({
      applinks: {
        apps: [],
        details: [
          {
            appID: "ABCDE12345.com.otopiyasa.otopiyasa",
            paths: ["/mobil-giris*", "/cars/*", "/verify-email", "/reset-password", "/offers", "/offers/*", "/radar"],
          },
        ],
      },
    });
  });
});

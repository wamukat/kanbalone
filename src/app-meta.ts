import packageJson from "../package.json" with { type: "json" };

export type AppMeta = {
  name: string;
  version: string;
};

export function readPackageMeta(): AppMeta {
  return { name: "Kanbalone", version: packageJson.version };
}

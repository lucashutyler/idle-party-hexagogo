/** The game update and content format a version was made for. */
export interface ContentNeeds {
  gameVersion: string;
  schemaVersion: string;
}

/** Answers of the version import routes. See docs/architecture/content.md → Moving versions between servers. */
export interface ArtworkRef {
  kind: string;
  id: string;
}

export interface ArtworkList {
  count: number;
  /** The first ones. */
  shown: ArtworkRef[];
}

export interface ImportedDraft {
  id: string;
  name: string;
  /** Things to fix before it can be published. */
  problems: number;
  /** Why this server can't publish it yet, if it can't. */
  blocked?: string;
  warnings: string[];
}

export interface FileImportResult {
  draft: ImportedDraft;
  /** The version uses these, the file's server has them and this one has none. */
  missing: ArtworkList;
  /** The version uses these and this server has another picture for them. */
  different: ArtworkList;
}

export interface LinkedServerStatus {
  configured: boolean;
  name: string;
  reachable?: boolean;
  gameVersion?: string;
  /** Why it can't be used. */
  problem?: string;
}

export interface LinkedVersion {
  id: string;
  name: string;
  isActive: boolean;
  publishedAt: string | null;
}

export interface LinkedImport {
  status: 'running' | 'done' | 'failed';
  versionName: string;
  by: string;
  startedAt: string;
  error?: string;
  draft?: ImportedDraft;
  artwork: {
    total: number;
    copied: number;
    failed: ArtworkList;
    /** Players would see these at once, so they wait for a yes. */
    held: ArtworkList;
  };
}

export interface DomainEntry {
  domain: string;
  count: number;
}

export interface NotableEmail {
  email: string;
  reason: string;
  category: "role-title" | "notable-org" | "government" | "education";
}

export interface AnalysisCategories {
  consumer: DomainEntry[];
  corporate: DomainEntry[];
  government: DomainEntry[];
  education: DomainEntry[];
  rssReaders: DomainEntry[];
  other: DomainEntry[];
}

export interface SubscriberAnalysis {
  summary: {
    totalSubscribers: number;
    uniqueDomains: number;
    analyzedAt: string;
    detectedFormat: "buttondown" | "generic";
    csvPath: string;
  };
  topDomains: DomainEntry[];
  categories: AnalysisCategories;
  notableEmails: NotableEmail[];
}

export interface AnalyzeOptions {
  csvPath: string;
  topN?: number; // default 50
}

import { createRequire } from "node:module";
import { simpleParser } from "mailparser";
import {
  ExtractionError,
  type ExtractedUnit,
  type ExtractionResult,
  type ExtractorInput,
  type FormatExtractor,
} from "../types.js";
import { normalizeLineText, streamToBoundedBuffer } from "../utils/extraction-helpers.js";

const require = createRequire(import.meta.url);

interface MsgReaderInstance {
  getFileData(): {
    subject?: string;
    senderName?: string;
    senderEmail?: string;
    recipients?: Array<{ name?: string; email?: string }>;
    body?: string;
    attachments?: Array<{ fileName?: string; contentLength?: number }>;
  };
}

type MsgReaderConstructor = new (buf: ArrayBuffer | Uint8Array) => MsgReaderInstance;

const loadedMsgModule = require("@kenjiuno/msgreader") as
  MsgReaderConstructor | { default: MsgReaderConstructor };
const MsgReader: MsgReaderConstructor =
  typeof loadedMsgModule === "function" ? loadedMsgModule : loadedMsgModule.default;

export class EmailExtractor implements FormatExtractor {
  public readonly extractorName = "email-extractor";
  public readonly supportedFormats = ["eml", "msg"] as const;

  canHandle(detectedFormat: string): boolean {
    return (this.supportedFormats as readonly string[]).includes(detectedFormat);
  }

  async extract(input: ExtractorInput): Promise<ExtractionResult> {
    const buffer = await streamToBoundedBuffer(input.stream, input.limits.maxFileSizeBytes);
    const units: ExtractedUnit[] = [];

    if (input.detectedFormat === "eml") {
      let parsed;
      try {
        parsed = await simpleParser(buffer);
      } catch {
        throw new ExtractionError("CORRUPTED_EML", "Unable to parse EML email message.");
      }

      const subject = parsed.subject?.trim() || "(No subject)";
      const headerSummary = [
        `Subject: ${subject}`,
        parsed.from?.text ? `From: ${parsed.from.text}` : null,
        parsed.to && !Array.isArray(parsed.to) ? `To: ${parsed.to.text}` : null,
        parsed.date ? `Date: ${parsed.date.toISOString()}` : null,
      ]
        .filter(Boolean)
        .join("\n");

      units.push({
        contentType: "email",
        content: headerSummary,
        sectionTitle: subject,
        sourceLabel: `Email "${subject}" (headers)`,
        location: { kind: "email_message", subject, section: "headers" },
      });

      const body = normalizeLineText(parsed.text || "");
      if (body) {
        units.push({
          contentType: "email",
          content: body,
          sectionTitle: subject,
          sourceLabel: `Email "${subject}" (body)`,
          location: { kind: "email_message", subject, section: "body" },
        });
      }

      if (parsed.attachments.length > 0) {
        const attachmentMeta = parsed.attachments
          .map((a) => `- ${a.filename || "unnamed"} (${a.contentType}, ${a.size} bytes)`)
          .join("\n");
        units.push({
          contentType: "email",
          content: `Attachments (metadata only, not executed):\n${attachmentMeta}`,
          sectionTitle: subject,
          sourceLabel: `Email "${subject}" (attachments)`,
          location: { kind: "email_message", subject, section: "attachment_metadata" },
        });
      }

      return {
        detectedFormat: "eml",
        category: "email",
        units,
        warnings: [],
        ocrUsed: false,
        metadata: { subject, attachmentCount: parsed.attachments.length },
      };
    }

    // Outlook .msg via @kenjiuno/msgreader
    let msgData;
    try {
      const reader = new MsgReader(new Uint8Array(buffer));
      msgData = reader.getFileData();
    } catch {
      throw new ExtractionError("CORRUPTED_MSG", "Unable to parse Outlook .msg email.");
    }

    const subject = msgData.subject?.trim() || "(No subject)";
    const recipients = (msgData.recipients ?? [])
      .map((r) => [r.name, r.email].filter(Boolean).join(" "))
      .filter(Boolean)
      .join(", ");

    const headerSummary = [
      `Subject: ${subject}`,
      msgData.senderName || msgData.senderEmail
        ? `From: ${[msgData.senderName, msgData.senderEmail].filter(Boolean).join(" ")}`
        : null,
      recipients ? `To: ${recipients}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    units.push({
      contentType: "email",
      content: headerSummary,
      sectionTitle: subject,
      sourceLabel: `Email "${subject}" (headers)`,
      location: { kind: "email_message", subject, section: "headers" },
    });

    const body = normalizeLineText(msgData.body ?? "");
    if (body) {
      units.push({
        contentType: "email",
        content: body,
        sectionTitle: subject,
        sourceLabel: `Email "${subject}" (body)`,
        location: { kind: "email_message", subject, section: "body" },
      });
    }

    const attachments = msgData.attachments ?? [];
    if (attachments.length > 0) {
      const meta = attachments
        .map((a) => `- ${a.fileName || "unnamed"} (${a.contentLength ?? 0} bytes)`)
        .join("\n");
      units.push({
        contentType: "email",
        content: `Attachments (metadata only):\n${meta}`,
        sectionTitle: subject,
        sourceLabel: `Email "${subject}" (attachments)`,
        location: { kind: "email_message", subject, section: "attachment_metadata" },
      });
    }

    return {
      detectedFormat: "msg",
      category: "email",
      units,
      warnings: [],
      ocrUsed: false,
      metadata: { subject, attachmentCount: attachments.length },
    };
  }
}

import PDFDocument from 'pdfkit';
import type {
  Assessment,
  DetailedReportContent,
  ExecutiveReportContent,
  MoneyFigure,
  TierPricing,
} from '@nautilus/shared';

// ==============================================================================
// Enterprise-style PDF report generation (PDFKit).
// Renders the effective (AI + human-reviewed) detailed report content.
// ==============================================================================

const COLORS = {
  navy: '#0f2a4a',
  blue: '#2563eb',
  text: '#1e293b',
  muted: '#64748b',
  light: '#f1f5f9',
  border: '#cbd5e1',
  white: '#ffffff',
};

const FONT = 'Helvetica';
const FONT_BOLD = 'Helvetica-Bold';
const FONT_OBLIQUE = 'Helvetica-Oblique';

export interface PdfInput {
  assessment: Assessment;
  content: DetailedReportContent;
  tierName: string;
  reportId: string;
  generatedLabel?: string;
}

function money(fig: MoneyFigure | null | undefined): string {
  if (!fig) return 'Insufficient information';
  if (fig.basis === 'unknown' || (fig.min == null && fig.max == null)) {
    return `Insufficient information${fig.notes ? ` - ${fig.notes}` : ''}`;
  }
  const fmt = (n: number) =>
    `${fig.currency === 'USD' ? '$' : fig.currency + ' '}${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  const range = fig.min != null && fig.max != null ? `${fmt(fig.min)} - ${fmt(fig.max)}` : fmt((fig.min ?? fig.max) as number);
  const basis = fig.basis === 'verified' ? 'verified input' : 'estimate';
  return `${range} (${basis})${fig.notes ? ` - ${fig.notes}` : ''}`;
}

function bullets(doc: InstanceType<typeof PDFDocument>, items: string[] | undefined): void {
  if (!items || items.length === 0) return;
  for (const item of items) {
    doc.font(FONT).fontSize(9.5).fillColor(COLORS.text).text(`•  ${item}`, doc.x + 14, doc.y, {
      width: doc.page.width - doc.page.margins.left - doc.page.margins.right - 14,
      paragraphGap: 3,
    });
  }
  doc.moveDown(0.4);
}

export async function generateReportPdf(input: PdfInput): Promise<Buffer> {
  const { assessment, content, tierName, reportId } = input;
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 64, bottom: 64, left: 56, right: 56 },
    bufferPages: true,
    info: {
      Title: `${assessment.title} - Architecture & ROI Assessment`,
      Author: 'Nautilus',
      Subject: 'AI Architecture & ROI Assessment Report',
    },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

  // -- Page decoration (header + footer) ------------------------------------
  const decorate = (): void => {
    const y = doc.page.margins.top;
    doc.save();
    doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.navy).text('NAUTILUS', doc.page.margins.left, y - 24, { continued: true });
    doc.font(FONT).fontSize(8).fillColor(COLORS.muted).text('   AI Architecture & ROI Assessment', { continued: false });
    doc.font(FONT).fontSize(8).fillColor(COLORS.muted).text('Confidential - prepared for the customer', doc.page.margins.left, y - 24, {
      width: pageWidth,
      align: 'right',
    });
    doc.moveTo(doc.page.margins.left, y - 10).lineTo(doc.page.width - doc.page.margins.right, y - 10).lineWidth(0.7).strokeColor(COLORS.border).stroke();
    doc.restore();
  };

  doc.on('pageAdded', decorate);

  const heading = (title: string): void => {
    if (doc.y > doc.page.height - 160) doc.addPage();
    doc.moveDown(0.6);
    doc.font(FONT_BOLD).fontSize(13).fillColor(COLORS.navy).text(title.toUpperCase(), { characterSpacing: 0.5 });
    doc.moveTo(doc.x, doc.y + 2).lineTo(doc.x + pageWidth, doc.y + 2).lineWidth(1).strokeColor(COLORS.blue).stroke();
    doc.moveDown(0.5);
  };

  const subheading = (title: string): void => {
    doc.moveDown(0.3);
    doc.font(FONT_BOLD).fontSize(10.5).fillColor(COLORS.blue).text(title);
    doc.moveDown(0.2);
  };

  const body = (text: string): void => {
    doc.font(FONT).fontSize(9.5).fillColor(COLORS.text).text(text, { align: 'left', lineGap: 1.5 });
    doc.moveDown(0.4);
  };

  // Simple two/three-column table with wrapped cells.
  const table = (headers: string[], rows: string[][], widths: number[]): void => {
    const drawRow = (cells: string[], bold: boolean, fill: string | null) => {
      const x0 = doc.page.margins.left;
      const padded = widths.map((w, i) => ({ w, text: cells[i] ?? '' }));
      let rowHeight = 0;
      for (const cell of padded) {
        doc.font(bold ? FONT_BOLD : FONT).fontSize(8.5);
        const h = doc.heightOfString(cell.text, { width: cell.w - 8 });
        rowHeight = Math.max(rowHeight, h);
      }
      rowHeight += 8;
      if (doc.y + rowHeight > doc.page.height - doc.page.margins.bottom - 20) {
        doc.addPage();
      }
      if (fill) {
        doc.rect(x0, doc.y, pageWidth, rowHeight).fillColor(fill).fill();
      }
      let x = x0;
      doc.font(bold ? FONT_BOLD : FONT).fontSize(8.5).fillColor(COLORS.text);
      for (const cell of padded) {
        doc.text(cell.text, x + 4, doc.y + 4, { width: cell.w - 8 });
        x += cell.w;
      }
      doc.moveTo(x0, doc.y + rowHeight).lineTo(x0 + pageWidth, doc.y + rowHeight).lineWidth(0.5).strokeColor(COLORS.border).stroke();
      doc.y = doc.y + rowHeight;
    };
    drawRow(headers, true, COLORS.light);
    rows.forEach((r, i) => drawRow(r, false, i % 2 === 1 ? '#f8fafc' : null));
    doc.moveDown(0.5);
  };

  // Monospace source block (used for the Mermaid diagram source). Page-break
  // aware: moves to a new page when the block does not fit.
  const codeBlock = (source: string): void => {
    const x0 = doc.page.margins.left;
    doc.font('Courier').fontSize(7.5);
    const height = doc.heightOfString(source, { width: pageWidth - 16 }) + 14;
    if (doc.y + height > doc.page.height - doc.page.margins.bottom - 20) {
      doc.addPage();
      decorate();
    }
    doc.rect(x0, doc.y, pageWidth, height).fillColor('#f8fafc').fill();
    doc.font('Courier').fontSize(7.5).fillColor(COLORS.text).text(source, x0 + 8, doc.y + 7, {
      width: pageWidth - 16,
      lineGap: 1,
    });
    doc.y += height + 8;
  };

  // -- Cover ------------------------------------------------------------------
  decorate();
  doc.moveDown(2);
  doc.font(FONT_BOLD).fontSize(24).fillColor(COLORS.navy).text('Architecture & ROI Assessment', { align: 'left' });
  doc.moveDown(0.3);
  doc.font(FONT).fontSize(12).fillColor(COLORS.muted).text(assessment.title);
  doc.moveDown(1.2);

  const coverRows: [string, string][] = [
    ['Report type', tierName],
    ['Prepared for', assessment.companyName || 'Customer'],
    ['Industry', assessment.industry || '-'],
    ['Report ID', reportId],
    ['Generated', new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })],
  ];
  table(['Field', 'Value'], coverRows.map((r) => [r[0], r[1]]), [140, pageWidth - 140]);

  doc.moveDown(1);
  doc.font(FONT_OBLIQUE).fontSize(8.5).fillColor(COLORS.muted).text(
    'This report is a preliminary expert analysis based on the submitted architecture diagram and the information provided by the customer. ' +
      'It has been reviewed by a Nautilus expert before delivery. It does not constitute a production-readiness, security-audit or investment guarantee. ' +
      'All financial figures are estimates unless explicitly marked as verified customer inputs.'
  );

  // -- Sections -----------------------------------------------------------------
  doc.addPage();
  decorate();

  heading('Executive Summary');
  body(content.executiveSummary);

  heading('Existing Architecture Overview');
  body(content.architectureAnalysis);

  if (content.componentAnalyses.length > 0) {
    heading('Component-by-Component Analysis');
    for (const c of content.componentAnalyses) {
      subheading(`${c.component} · ${c.category}`);
      body(c.analysis);
      if (c.risks.length) {
        doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.navy).text('Risks:');
        bullets(doc, c.risks);
      }
      if (c.recommendations.length) {
        doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.navy).text('Recommendations:');
        bullets(doc, c.recommendations);
      }
    }
  }

  heading('Technical Feasibility');
  body(`Rating: ${content.feasibilityAssessment.rating}`);
  body(content.feasibilityAssessment.rationale);
  if (content.feasibilityAssessment.conditionsForSuccess.length) {
    subheading('Conditions for success');
    bullets(doc, content.feasibilityAssessment.conditionsForSuccess);
  }

  if (content.gaps.length > 0) {
    heading('Architecture Gaps & Bottlenecks');
    table(
      ['Area', 'Severity', 'Gap', 'Recommendation'],
      content.gaps.map((g) => [g.area, g.severity, g.description, g.recommendation]),
      [80, 55, (pageWidth - 135) * 0.5, (pageWidth - 135) * 0.5]
    );
  }

  if (content.aiOpportunities.length > 0) {
    heading('AI Integration Opportunities');
    table(
      ['Opportunity', 'Feasibility', 'Complexity', 'Business value'],
      content.aiOpportunities.map((o) => [o.title, o.feasibility, o.implementationComplexity, o.expectedBusinessValue]),
      [120, 70, 70, pageWidth - 260]
    );
    for (const o of content.aiOpportunities) {
      subheading(o.title);
      body(o.description);
      if (o.prerequisites.length) {
        doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.navy).text('Prerequisites:');
        bullets(doc, o.prerequisites);
      }
    }
  }

  heading('Recommended Target Architecture');
  body(content.targetArchitecture.description);
  subheading('Key components');
  bullets(doc, content.targetArchitecture.keyComponents);
  subheading('Proposed changes');
  bullets(doc, content.targetArchitecture.proposedChanges);
  if (content.targetArchitecture.migrationNotes) {
    subheading('Migration notes');
    body(content.targetArchitecture.migrationNotes);
  }
  if (content.targetArchitecture.mermaidDiagram) {
    subheading('Refined target architecture (Mermaid source)');
    codeBlock(content.targetArchitecture.mermaidDiagram);
  }

  if (content.technologyRecommendations.length > 0) {
    heading('Technology Recommendations');
    table(
      ['Area', 'Recommendation', 'Rationale'],
      content.technologyRecommendations.map((t) => [t.area, t.recommendation, t.rationale]),
      [90, (pageWidth - 90) * 0.45, (pageWidth - 90) * 0.55]
    );
  }

  // -- Cost & ROI -----------------------------------------------------------------
  doc.addPage();
  decorate();
  heading('Cost Analysis');
  if (content.costEstimates.assumptions.length) {
    subheading('Assumptions');
    bullets(doc, content.costEstimates.assumptions);
  }
  table(
    ['Item', 'Figure'],
    [
      ['Current infrastructure (monthly)', money(content.costEstimates.currentInfrastructureMonthly)],
      ['Target infrastructure (monthly)', money(content.costEstimates.targetInfrastructureMonthly)],
      ['LLM costs (monthly)', money(content.costEstimates.llmCostsMonthly)],
      ['Implementation cost (one-time)', money(content.costEstimates.implementationCost)],
      ['Ongoing operating cost (monthly)', money(content.costEstimates.ongoingOperatingCostMonthly)],
    ],
    [200, pageWidth - 200]
  );

  heading('ROI Assessment');
  if (content.roiAnalysis.assumptions.length) {
    subheading('Assumptions');
    bullets(doc, content.roiAnalysis.assumptions);
  }
  table(
    ['Scenario', 'Annual savings', 'Required investment', 'Payback'],
    content.roiAnalysis.scenarios.map((s) => [
      s.name.charAt(0).toUpperCase() + s.name.slice(1),
      money(s.annualOperationalSavings),
      money(s.requiredInvestment),
      s.paybackPeriodMonths != null ? `${s.paybackPeriodMonths} months` : 'Not calculable',
    ]),
    [80, (pageWidth - 80) * 0.4, (pageWidth - 80) * 0.4, pageWidth - 80 - (pageWidth - 80) * 0.8]
  );
  for (const s of content.roiAnalysis.scenarios) {
    doc.font(FONT_OBLIQUE).fontSize(8.5).fillColor(COLORS.muted).text(`${s.name}: ${s.rationale}`, { paragraphGap: 4 });
  }
  if (content.roiAnalysis.insufficientDataNotes.length) {
    subheading('Insufficient data notes');
    bullets(doc, content.roiAnalysis.insufficientDataNotes);
  }

  // -- Complexity / security / risks ------------------------------------------------
  doc.addPage();
  decorate();
  heading('Implementation Complexity');
  body(`Rating: ${content.implementationComplexity.rating} - estimated ${content.implementationComplexity.estimatedPhases} phase(s).`);
  body(content.implementationComplexity.rationale);
  if (content.implementationComplexity.keyDependencies.length) {
    subheading('Key dependencies');
    bullets(doc, content.implementationComplexity.keyDependencies);
  }

  heading('Security & Compliance Considerations');
  subheading('Considerations');
  bullets(doc, content.securityCompliance.considerations);
  subheading('Potential gaps');
  bullets(doc, content.securityCompliance.potentialGaps);
  subheading('Recommendations');
  bullets(doc, content.securityCompliance.recommendations);

  if (content.risks.length > 0) {
    heading('Risk Assessment & Mitigation');
    table(
      ['Risk', 'Likelihood', 'Impact', 'Mitigation'],
      content.risks.map((r) => [r.risk, r.likelihood, r.impact, r.mitigation]),
      [(pageWidth - 160) * 0.4, 50, 50, (pageWidth - 160) * 0.6]
    );
  }

  // -- Roadmap & closing -----------------------------------------------------------------
  doc.addPage();
  decorate();
  heading('Implementation Roadmap');
  for (const phase of content.roadmap) {
    subheading(`Phase ${phase.phaseNumber}: ${phase.title} · ${phase.suggestedDuration}`);
    doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.navy).text('Activities:');
    bullets(doc, phase.activities);
    doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.navy).text('Expected outcomes:');
    bullets(doc, phase.expectedOutcomes);
  }

  heading('Final Recommendations');
  bullets(doc, content.finalRecommendations);

  heading('Assumptions, Data Quality & Limitations');
  subheading('Assumptions');
  bullets(doc, content.assumptions);
  if (content.dataQuality.verifiedInputs.length) {
    subheading('Verified inputs');
    bullets(doc, content.dataQuality.verifiedInputs);
  }
  if (content.dataQuality.estimates.length) {
    subheading('Estimates');
    bullets(doc, content.dataQuality.estimates);
  }
  if (content.dataQuality.missingInformation.length) {
    subheading('Missing information');
    bullets(doc, content.dataQuality.missingInformation);
  }
  doc.moveDown(0.6);
  doc.font(FONT_OBLIQUE).fontSize(8.5).fillColor(COLORS.muted).text(
    'Limitations: This assessment is based on the submitted architecture diagram and customer-provided context. ' +
      'It is not a substitute for a hands-on technical audit, penetration test or financial due diligence. ' +
      'Financial figures are planning estimates, not guarantees.'
  );

  // -- Footers with page numbers -----------------------------------------------------------
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const footerY = doc.page.height - doc.page.margins.bottom + 24;
    doc
      .font(FONT)
      .fontSize(8)
      .fillColor(COLORS.muted)
      .text(
        `Nautilus - Confidential    |    Page ${i + 1} of ${range.count}`,
        doc.page.margins.left,
        footerY,
        { width: pageWidth, align: 'center' }
      );
  }

  doc.end();
  return done;
}

// ==============================================================================
// Executive brief PDF (concise, card-based deliverable).
// ------------------------------------------------------------------------------
// One short document: verdict headline, summary, weight cards, key findings
// with status, top risks and next steps. Fits on roughly two A4 pages.
// ==============================================================================

export interface ExecutivePdfInput {
  assessment: Assessment;
  content: ExecutiveReportContent;
  tierName: string;
  reportId: string;
  generatedLabel?: string;
}

const FINDING_STATUS_COLORS: Record<ExecutiveReportContent['keyFindings'][number]['status'], string> = {
  strength: '#16a34a',
  watch: '#d97706',
  critical: '#dc2626',
};

export async function generateExecutiveReportPdf(input: ExecutivePdfInput): Promise<Buffer> {
  const { assessment, content, tierName, reportId } = input;
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 64, bottom: 64, left: 56, right: 56 },
    bufferPages: true,
    info: {
      Title: `${assessment.title} - Executive Brief`,
      Author: 'Nautilus',
      Subject: 'AI Architecture & ROI Assessment - Executive Brief',
    },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

  const decorate = (): void => {
    const y = doc.page.margins.top;
    doc.save();
    doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.navy).text('NAUTILUS', doc.page.margins.left, y - 24, { continued: true });
    doc.font(FONT).fontSize(8).fillColor(COLORS.muted).text('   AI Architecture & ROI Assessment', { continued: false });
    doc.font(FONT).fontSize(8).fillColor(COLORS.muted).text('Confidential - prepared for the customer', doc.page.margins.left, y - 24, {
      width: pageWidth,
      align: 'right',
    });
    doc.moveTo(doc.page.margins.left, y - 10).lineTo(doc.page.width - doc.page.margins.right, y - 10).lineWidth(0.7).strokeColor(COLORS.border).stroke();
    doc.restore();
  };

  doc.on('pageAdded', decorate);

  const heading = (title: string): void => {
    if (doc.y > doc.page.height - 160) doc.addPage();
    doc.moveDown(0.6);
    doc.font(FONT_BOLD).fontSize(13).fillColor(COLORS.navy).text(title.toUpperCase(), { characterSpacing: 0.5 });
    doc.moveTo(doc.x, doc.y + 2).lineTo(doc.x + pageWidth, doc.y + 2).lineWidth(1).strokeColor(COLORS.blue).stroke();
    doc.moveDown(0.5);
  };

  const body = (text: string): void => {
    doc.font(FONT).fontSize(9.5).fillColor(COLORS.text).text(text, { align: 'left', lineGap: 1.5 });
    doc.moveDown(0.4);
  };

  const table = (headers: string[], rows: string[][], widths: number[]): void => {
    const drawRow = (cells: string[], bold: boolean, fill: string | null) => {
      const x0 = doc.page.margins.left;
      const padded = widths.map((w, i) => ({ w, text: cells[i] ?? '' }));
      let rowHeight = 0;
      for (const cell of padded) {
        doc.font(bold ? FONT_BOLD : FONT).fontSize(8.5);
        const h = doc.heightOfString(cell.text, { width: cell.w - 8 });
        rowHeight = Math.max(rowHeight, h);
      }
      rowHeight += 8;
      if (doc.y + rowHeight > doc.page.height - doc.page.margins.bottom - 20) {
        doc.addPage();
        decorate();
      }
      if (fill) {
        doc.rect(x0, doc.y, pageWidth, rowHeight).fillColor(fill).fill();
      }
      let x = x0;
      doc.font(bold ? FONT_BOLD : FONT).fontSize(8.5).fillColor(COLORS.text);
      for (const cell of padded) {
        doc.text(cell.text, x + 4, doc.y + 4, { width: cell.w - 8 });
        x += cell.w;
      }
      doc.moveTo(x0, doc.y + rowHeight).lineTo(x0 + pageWidth, doc.y + rowHeight).lineWidth(0.5).strokeColor(COLORS.border).stroke();
      doc.y = doc.y + rowHeight;
    };
    drawRow(headers, true, COLORS.light);
    rows.forEach((r, i) => drawRow(r, false, i % 2 === 1 ? '#f8fafc' : null));
    doc.moveDown(0.5);
  };

  // Weight cards: two per row, label / big value / detail.
  const cards = (items: ExecutiveReportContent['cards']): void => {
    const gap = 12;
    const cardWidth = (pageWidth - gap) / 2;
    let y = doc.y;
    for (let i = 0; i < items.length; i += 2) {
      const row = items.slice(i, i + 2);
      // Measure the tallest card in this row.
      let cardHeight = 58;
      for (const card of row) {
        doc.font(FONT).fontSize(8);
        const h = 26 + doc.heightOfString(card.detail, { width: cardWidth - 16 });
        cardHeight = Math.max(cardHeight, h);
      }
      if (y + cardHeight > doc.page.height - doc.page.margins.bottom - 20) {
        doc.addPage();
        decorate();
        y = doc.y;
      }
      row.forEach((card, col) => {
        const x = doc.page.margins.left + col * (cardWidth + gap);
        doc.rect(x, y, cardWidth, cardHeight).fillColor(COLORS.light).fill();
        doc.rect(x, y, 3, cardHeight).fillColor(COLORS.blue).fill();
        doc.font(FONT_BOLD).fontSize(7.5).fillColor(COLORS.muted).text(card.label.toUpperCase(), x + 10, y + 7, {
          width: cardWidth - 16,
          characterSpacing: 0.4,
        });
        doc.font(FONT_BOLD).fontSize(13).fillColor(COLORS.navy).text(card.value, x + 10, y + 19, { width: cardWidth - 16 });
        doc.font(FONT).fontSize(8).fillColor(COLORS.text).text(card.detail, x + 10, y + 36, { width: cardWidth - 16 });
      });
      y += cardHeight + gap;
      doc.y = y;
    }
    doc.moveDown(0.3);
  };

  // -- Cover ------------------------------------------------------------------
  decorate();
  doc.moveDown(2);
  doc.font(FONT_BOLD).fontSize(24).fillColor(COLORS.navy).text('Executive Brief', { align: 'left' });
  doc.moveDown(0.3);
  doc.font(FONT).fontSize(12).fillColor(COLORS.muted).text(assessment.title);
  doc.moveDown(1.2);

  const coverRows: [string, string][] = [
    ['Report type', tierName],
    ['Prepared for', assessment.companyName || 'Customer'],
    ['Industry', assessment.industry || '-'],
    ['Report ID', reportId],
    ['Generated', new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })],
  ];
  table(['Field', 'Value'], coverRows.map((r) => [r[0], r[1]]), [140, pageWidth - 140]);

  doc.moveDown(1);
  doc.font(FONT_OBLIQUE).fontSize(8.5).fillColor(COLORS.muted).text(
    'This executive brief summarizes a preliminary expert analysis of the submitted architecture diagram and the information provided by the customer. ' +
      'It has been reviewed by a Nautilus expert before delivery. It does not constitute a production-readiness, security-audit or investment guarantee.'
  );

  // -- Brief -------------------------------------------------------------------
  doc.addPage();
  decorate();

  heading('Verdict');
  doc.font(FONT_BOLD).fontSize(14).fillColor(COLORS.navy).text(content.headline, { lineGap: 2 });
  doc.moveDown(0.6);
  body(content.summary);

  if (content.cards.length > 0) {
    heading('Key Figures');
    cards(content.cards);
  }

  if (content.keyFindings.length > 0) {
    heading('Key Findings');
    for (const f of content.keyFindings) {
      const startY = doc.y;
      doc.font(FONT).fontSize(9.5).fillColor(COLORS.text).text(`•  ${f.finding}`, doc.x + 14, doc.y, {
        width: pageWidth - 14 - 70,
        paragraphGap: 3,
      });
      doc.font(FONT_BOLD).fontSize(8).fillColor(FINDING_STATUS_COLORS[f.status]).text(f.status.toUpperCase(), doc.page.width - doc.page.margins.right - 60, startY, {
        width: 60,
        align: 'right',
      });
      doc.y = Math.max(doc.y, startY + 12);
    }
    doc.moveDown(0.4);
  }

  if (content.topRisks.length > 0) {
    heading('Top Risks');
    table(
      ['Risk', 'Impact'],
      content.topRisks.map((r) => [r.risk, r.impact]),
      [pageWidth - 90, 90]
    );
  }

  if (content.recommendedNextSteps.length > 0) {
    heading('Recommended Next Steps');
    content.recommendedNextSteps.forEach((step, i) => {
      doc.font(FONT).fontSize(9.5).fillColor(COLORS.text).text(`${i + 1}.  ${step}`, { paragraphGap: 3 });
    });
  }

  doc.moveDown(0.8);
  doc.font(FONT_OBLIQUE).fontSize(8.5).fillColor(COLORS.muted).text(
    'Limitations: based on the submitted architecture diagram and customer-provided context. Not a substitute for a hands-on technical audit.'
  );

  // -- Footers with page numbers ------------------------------------------------
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const footerY = doc.page.height - doc.page.margins.bottom + 24;
    doc
      .font(FONT)
      .fontSize(8)
      .fillColor(COLORS.muted)
      .text(
        `Nautilus - Confidential    |    Page ${i + 1} of ${range.count}`,
        doc.page.margins.left,
        footerY,
        { width: pageWidth, align: 'center' }
      );
  }

  doc.end();
  return done;
}
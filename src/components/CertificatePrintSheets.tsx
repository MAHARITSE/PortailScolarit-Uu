import { useEffect } from 'react';
import {
  buildCertificatePrintSheets,
  computeCertificatePrintLayout,
} from '../services/certificatePrintLayout';
import {
  CertificateSettings,
  DocumentTemplate,
  EnrichedInscription,
} from '../types/scolarite';
import { CertificateDocument } from './CertificateDocument';

interface CertificatePrintSheetsProps {
  records: EnrichedInscription[];
  template: DocumentTemplate;
  settings?: CertificateSettings;
}

const PAGE_RULE_STYLE_ID = 'certificate-print-page-rule';
let mountedPrintSheetsCount = 0;

/**
 * Impression A4 des certificats, entièrement automatique :
 * - 1 destinataire    → 1 certificat pleine page A4 (1/A4)
 * - 2+ destinataires  → 2 certificats par page A4 (2/A4), empilés dans deux
 *                       demi-pages A4 exactes séparées par une ligne de découpe.
 *
 * Chaque feuille est dimensionnée au format A4 exact (avec marge de sécurité
 * sous-pixel de 2 mm) afin de garantir 2 certificats par page sur ordinateur
 * comme sur Android Print Spooler / PDF, sans débordement ni page blanche.
 */
export function CertificatePrintSheets({
  records,
  template,
  settings,
}: CertificatePrintSheetsProps) {
  const print = template.print;
  const layout = computeCertificatePrintLayout(template, records.length);
  const sheets = buildCertificatePrintSheets(records);

  useEffect(() => {
    mountedPrintSheetsCount += 1;
    let el = document.getElementById(
      PAGE_RULE_STYLE_ID
    ) as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement('style');
      el.id = PAGE_RULE_STYLE_ID;
      document.head.appendChild(el);
    }
    el.textContent = `@media print { @page { size: A4 ${layout.orientation}; margin: 0; } }`;

    return () => {
      mountedPrintSheetsCount = Math.max(0, mountedPrintSheetsCount - 1);
      if (mountedPrintSheetsCount === 0) {
        const node = document.getElementById(PAGE_RULE_STYLE_ID);
        if (node) node.remove();
      }
    };
  }, [layout.orientation]);

  if (sheets.length === 0) return null;

  return (
    <div className="certificate-sheets-root bg-white">
      {sheets.map((sheetRecords, sheetIndex) => {
        if (layout.perSheet === 1) {
          const record = sheetRecords[0];
          return (
            <section
              key={`sheet-${sheetIndex}`}
              className="certificate-sheet"
              style={{
                width: `${layout.sheetWidthMm}mm`,
                height: `${layout.sheetHeightMm}mm`,
                padding: `${layout.slotPaddingYMm}mm ${layout.slotPaddingXMm}mm`,
                backgroundColor: template.layout.backgroundColor || '#ffffff',
              }}
            >
              <CertificateDocument
                record={record}
                settings={settings}
                template={template}
                token={record.certificateToken}
                embedded
                scale={1}
                qrBoost={1}
              />
            </section>
          );
        }

        return (
          <section
            key={`sheet-${sheetIndex}`}
            className={`certificate-sheet ${
              layout.sideBySide
                ? 'certificate-sheet-row'
                : 'certificate-sheet-stacked'
            }`}
            style={{
              width: `${layout.sheetWidthMm}mm`,
              height: `${layout.sheetHeightMm}mm`,
              backgroundColor: template.layout.backgroundColor || '#ffffff',
            }}
          >
            {sheetRecords.map((record, index) => {
              const showCutLine =
                print.cutLine && sheetRecords.length === 2 && index === 0;
              return (
                <div
                  key={`${record.idInscription}-${index}`}
                  className={`certificate-slot${
                    showCutLine
                      ? layout.sideBySide
                        ? ' certificate-slot-cut-vertical'
                        : ' certificate-slot-cut-horizontal'
                      : ''
                  }`}
                  style={{
                    width: layout.sideBySide ? '50%' : '100%',
                    height: layout.sideBySide ? '100%' : '50%',
                    padding: `${layout.slotPaddingYMm}mm ${layout.slotPaddingXMm}mm`,
                  }}
                >
                  <div className="w-full my-auto">
                    <CertificateDocument
                      record={record}
                      settings={settings}
                      template={template}
                      token={record.certificateToken}
                      embedded
                      compact
                      scale={layout.scale}
                      qrBoost={layout.qrBoost}
                    />
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

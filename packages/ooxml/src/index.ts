export { prepareComments } from "./comment-marks";
export { repairComments } from "./comment-parts";
export { blankDocx, type DocxExtras, docx, paragraphXml, type Run } from "./docx";
export { blocksOf, type DocxBlock, type DocxContent, docxContent, headingStyles } from "./docx-text";
export { type Filled, fillPlaceholders, placeholdersOf } from "./fill";
export { newKeeper } from "./keeper";
export { hasPlaceholder, type Kept, keepPictures, restorePictures } from "./kept-pictures";
export { withoutMarks } from "./kept-sources";
export { type MarkdownParagraph, markdownDocx, markdownParagraphs } from "./markdown-docx";
export { simplifyMergeFields, simplifyMergeFieldsIn } from "./merge-fields";
export { prepareOdp, repairOdpComments } from "./odp-comments";
export { repairOdtComments } from "./odt-comments";
export {
  type SectionHeaders,
  withoutEmptyFirstPages,
  withSectionHeaders,
} from "./odt-sections";
export { withoutPreviewKeys } from "./picture-previews";
export { blankPptx, pptx, type Slide, type SlideLayout } from "./pptx";
export { pptxSlides, type SlideText } from "./pptx-read";
export { prepareOds } from "./prepare-odf";
export { prepareOdt } from "./prepare-odt";
export { replaceStartingWith } from "./replace";
export { type SvgFallbacks, svgFallbacks } from "./svg-fallbacks";
export { newSvgKeeper } from "./svg-keeper";
export { isPictureLost, withSvgStandIns } from "./svg-pictures";
export { TEMPLATES, type Template, type TemplateFormat } from "./templates";
export { boundedUnzip, isArchiveTooLarge, MAX_UNZIPPED_BYTES } from "./unzip";
export {
  blankXlsx,
  type CellStyle,
  type CellValue,
  columnName,
  SHEET_LIMITS,
  type Sheet,
  xlsx,
} from "./xlsx";
export { type Appended, appendRows } from "./xlsx-append";
export { type SheetCell, type SheetRow, type SheetRows, xlsxRows, xlsxSheets } from "./xlsx-read";
export { escapeXml } from "./zip";

/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import {
  getSelectionState,
  processCurrentPage,
  processCurrentSelection,
} from './processor';

declare global {
  // The popup injects this bundle and calls the function in the same isolated
  // world. Returning plain data keeps the executeScript boundary simple.
  var __pageToMarkdownProcess: (() => unknown) | undefined;
  var __pageToMarkdownProcessSelection: (() => unknown) | undefined;
  var __pageToMarkdownGetSelectionState: (() => unknown) | undefined;
}

globalThis.__pageToMarkdownProcess = processCurrentPage;
globalThis.__pageToMarkdownProcessSelection = processCurrentSelection;
globalThis.__pageToMarkdownGetSelectionState = getSelectionState;

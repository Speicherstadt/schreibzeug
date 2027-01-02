import type { ApiErrorCode } from "@schreibzeug/files-api";
import type { RefusalCode } from "@schreibzeug/pdf-sign";
import { m } from "../paraglide/messages";

/**
 * An error as the server or pdf-sign says it: `code` names it, `message` is in their words (German),
 * `detail` and `cause` fill in a message that names something else.
 */
export type Said = {
  code?: string | undefined;
  message: string;
  detail?: string | undefined;
  cause?: Said | undefined;
};

/**
 * Every code of the server (files-api API_MESSAGES) and of pdf-sign (RefusalCode) in the interface's
 * words; a new code there is a type error here until it has its words.
 */
const MESSAGES: Record<ApiErrorCode | RefusalCode, (said: Said) => string> = {
  not_found: () => m.errors_not_found(),
  owner_only: () => m.errors_owner_only(),
  view_only: () => m.errors_view_only(),
  name_taken: () => m.errors_name_taken(),
  name_hidden: () => m.errors_name_hidden(),
  not_a_file: () => m.errors_not_a_file(),
  not_a_folder: () => m.errors_not_a_folder(),
  target_not_found: () => m.errors_target_not_found(),
  target_not_a_folder: () => m.errors_target_not_a_folder(),
  version_not_found: () => m.errors_version_not_found(),
  move_into_foreign: () => m.errors_move_into_foreign(),
  move_into_itself: () => m.errors_move_into_itself(),
  rename_needs_folder: () => m.errors_rename_needs_folder(),
  not_in_trash: () => m.errors_not_in_trash(),
  parent_in_trash: () => m.errors_parent_in_trash(),
  file_too_large: () => m.errors_file_too_large(),
  request_too_large: () => m.errors_request_too_large(),
  changed_since: () => m.errors_changed_since(),
  session_gone: () => m.errors_session_gone(),
  not_all_saved: () => m.errors_not_all_saved(),
  bad_if_match: () => m.errors_bad_if_match(),
  not_an_image: () => m.errors_not_an_image(),
  image_not_found: () => m.errors_image_not_found(),
  version_gone_here: () => m.errors_version_gone_here(),
  server_only: () => m.errors_server_only(),
  trash_failed: () => m.errors_trash_failed(),
  folder_read_only: () => m.errors_folder_read_only(),
  folder_unreadable: () => m.errors_folder_unreadable(),
  file_unreadable: () => m.errors_file_unreadable(),
  file_in_use: () => m.errors_file_in_use(),
  entry_locked: () => m.errors_entry_locked(),
  disk_full: () => m.errors_disk_full(),
  already_yours: () => m.errors_already_yours(),
  no_account: () => m.errors_no_account(),
  invite_invalid: () => m.errors_invite_invalid(),
  import_not_set_up: () => m.errors_import_not_set_up(),
  import_not_allowed: () => m.errors_import_not_allowed(),
  link_expired: () => m.errors_link_expired(),
  import_unreachable: () => m.errors_import_unreachable(),
  archive_not_set_up: () => m.errors_archive_not_set_up(),
  archive_unreachable: () => m.errors_archive_unreachable(),
  archive_refused: () => m.errors_archive_refused(),
  archive_too_large: () => m.errors_archive_too_large(),
  archive_nothing_chosen: () => m.errors_archive_nothing_chosen(),
  archive_changed: () => m.errors_archive_changed(),
  archive_partly: (said) => m.errors_archive_partly({ reason: said.cause ? sayError(said.cause) : "" }),
  not_a_pdf: () => m.errors_not_a_pdf(),
  pdf_too_large: () => m.errors_pdf_too_large(),
  signing_only_pdf: () => m.errors_signing_only_pdf(),
  signing_file_changed: () => m.errors_signing_file_changed(),
  signing_changed_outside: () => m.errors_signing_changed_outside(),
  signing_not_your_turn: () => m.errors_signing_not_your_turn(),
  signing_link_invalid: () => m.errors_signing_link_invalid(),
  signing_request_not_found: () => m.errors_signing_request_not_found(),
  signing_mail_not_set_up: () => m.errors_signing_mail_not_set_up(),
  signing_mail_limit: () => m.errors_signing_mail_limit(),
  signing_mail_not_now: () => m.errors_signing_mail_not_now(),
  signing_changed_meanwhile: () => m.errors_signing_changed_meanwhile(),
  signing_certificate_expired: () => m.errors_signing_certificate_expired(),
  signature_too_large: () => m.errors_signature_too_large(),
  too_many_requests: () => m.errors_too_many_requests(),
  signed_out: () => m.errors_signed_out(),
  foreign_origin: () => m.errors_foreign_origin(),
  token_not_found: () => m.errors_token_not_found(),
  token_invalid: () => m.errors_token_invalid(),
  token_read_only: () => m.errors_token_read_only(),
  app_only: () => m.errors_app_only(),
  account_locked: () => m.errors_account_locked(),
  admin_only: () => m.errors_admin_only(),
  account_not_found: () => m.errors_account_not_found(),
  lock_self: () => m.errors_lock_self(),
  last_admin: () => m.errors_last_admin(),
  transfer_target: () => m.errors_transfer_target(),
  account_changed: () => m.errors_account_changed(),
  no_password: () => m.errors_no_password(),
  internal: () => m.errors_internal(),
  xref_mismatch: () => m.errors_xref_mismatch(),
  unreadable_end: () => m.errors_unreadable_end(),
  too_many_objects: () => m.errors_too_many_objects(),
  encrypted: () => m.errors_encrypted(),
  certified_no_change: () => m.errors_certified_no_change(),
  certified_no_annotation: () => m.errors_certified_no_annotation(),
  wrong_password: () => m.errors_wrong_password(),
  certificate_unreadable: (said) => m.errors_certificate_unreadable({ error: said.detail ?? "" }),
  no_rsa_key: () => m.errors_no_rsa_key(),
  no_certificate: () => m.errors_no_certificate(),
  no_placeholder: () => m.errors_no_placeholder(),
  placeholder_damaged: () => m.errors_placeholder_damaged(),
  too_large_for_placeholder: () => m.errors_too_large_for_placeholder(),
  signature_does_not_fit: () => m.errors_signature_does_not_fit(),
  no_timestamp: () => m.errors_no_timestamp(),
  no_media_box: () => m.errors_no_media_box(),
  empty_media_box: () => m.errors_empty_media_box(),
  rotate_not_a_number: () => m.errors_rotate_not_a_number(),
  rotate_unknown: () => m.errors_rotate_unknown(),
  field_off_page: () => m.errors_field_off_page(),
  page_missing: () => m.errors_page_missing(),
  no_fields: () => m.errors_no_fields(),
  too_many_fields: () => m.errors_too_many_fields(),
  ink_empty: () => m.errors_ink_empty(),
  ink_too_many_points: () => m.errors_ink_too_many_points(),
  ink_invalid_points: () => m.errors_ink_invalid_points(),
  linearized: () => m.errors_linearized(),
};

const hasWords = (code: string): code is keyof typeof MESSAGES => Object.hasOwn(MESSAGES, code);

/**
 * What went wrong in the interface's language; an error without a code, or with one this app does
 * not know (a newer server), in the words it came with.
 */
export const sayError = (said: Said): string =>
  said.code !== undefined && hasWords(said.code) ? MESSAGES[said.code](said) : said.message;

/** A refusal of pdf-sign (`Signed`) in the interface's language. */
export const sayRefusal = ({ code, error, detail }: { code: RefusalCode; error: string; detail?: string }) =>
  sayError({ code, message: error, detail });

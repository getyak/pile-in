import { t } from './i18n.mjs';
import { APIError } from './store.mjs';

export function readContactLabelName(value) {
  const name = typeof value === 'string' && value.length <= 256 ? value.normalize('NFKC').trim() : '';
  if (!name || [...name].length > 24 || !name.isWellFormed() || /\p{Cc}/u.test(name)) {
    throw new APIError(400, 'contact_label_name_invalid', t('servererrors.contact_label_name_invalid'));
  }
  return name;
}

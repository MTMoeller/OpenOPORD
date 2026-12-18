import { cardTypeLabel, type DoctrinePack } from '@openopord/doctrine';
import { CARD_TYPE_DEFS, isCardType } from '@openopord/domain';

/** The Card type's name in the plan's doctrine pack, else the built-in name. */
export function typeLabel(pack: DoctrinePack, type: string, plural = false): string {
  const fromPack = cardTypeLabel(pack, type, plural);
  if (fromPack) return fromPack;
  if (isCardType(type)) return plural ? CARD_TYPE_DEFS[type].plural : CARD_TYPE_DEFS[type].label;
  return type;
}

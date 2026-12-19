/**
 * Israeli cities with display names + centroids. Used when the user declines location permission
 * (pick a city → its centroid), to label a snapped point, and by the Market seed script.
 */
import { haversineKm } from './geo.ts';

export interface City {
  id: string;
  en: string;
  he: string;
  lat: number;
  lng: number;
}

export const CITIES: readonly City[] = [
  { id: 'tel_aviv', en: 'Tel Aviv', he: 'תל אביב', lat: 32.0853, lng: 34.7818 },
  { id: 'ramat_gan', en: 'Ramat Gan', he: 'רמת גן', lat: 32.0684, lng: 34.8248 },
  { id: 'givatayim', en: 'Givatayim', he: 'גבעתיים', lat: 32.0722, lng: 34.8125 },
  { id: 'herzliya', en: 'Herzliya', he: 'הרצליה', lat: 32.1624, lng: 34.8447 },
  { id: 'rishon_lezion', en: 'Rishon LeZion', he: 'ראשון לציון', lat: 31.973, lng: 34.7925 },
  { id: 'holon', en: 'Holon', he: 'חולון', lat: 32.0158, lng: 34.7874 },
  { id: 'bat_yam', en: 'Bat Yam', he: 'בת ים', lat: 32.0171, lng: 34.7454 },
  { id: 'petah_tikva', en: 'Petah Tikva', he: 'פתח תקווה', lat: 32.0871, lng: 34.8875 },
  { id: 'bnei_brak', en: 'Bnei Brak', he: 'בני ברק', lat: 32.0807, lng: 34.8338 },
  { id: 'raanana', en: "Ra'anana", he: 'רעננה', lat: 32.1848, lng: 34.8713 },
  { id: 'kfar_saba', en: 'Kfar Saba', he: 'כפר סבא', lat: 32.175, lng: 34.9069 },
  { id: 'netanya', en: 'Netanya', he: 'נתניה', lat: 32.3215, lng: 34.8532 },
  { id: 'rehovot', en: 'Rehovot', he: 'רחובות', lat: 31.8928, lng: 34.8113 },
  { id: 'modiin', en: "Modi'in", he: 'מודיעין', lat: 31.898, lng: 35.0104 },
  { id: 'ashdod', en: 'Ashdod', he: 'אשדוד', lat: 31.8044, lng: 34.6553 },
  { id: 'jerusalem', en: 'Jerusalem', he: 'ירושלים', lat: 31.7683, lng: 35.2137 },
  { id: 'haifa', en: 'Haifa', he: 'חיפה', lat: 32.794, lng: 34.9896 },
  { id: 'kiryat_motzkin', en: 'Kiryat Motzkin', he: 'קריית מוצקין', lat: 32.8371, lng: 35.0775 },
  { id: 'beer_sheva', en: "Be'er Sheva", he: 'באר שבע', lat: 31.2518, lng: 34.7913 },
];

export const cityById = (id: string): City | undefined => CITIES.find((c) => c.id === id);

/** Nearest known city (labels a snapped seller point; null if > 15 km from every city). */
export function nearestCity(lat: number, lng: number, maxKm = 15): City | null {
  let best: { c: City; d: number } | null = null;
  for (const c of CITIES) {
    const d = haversineKm({ lat, lng }, c);
    if (!best || d < best.d) best = { c, d };
  }
  return best && best.d <= maxKm ? best.c : null;
}

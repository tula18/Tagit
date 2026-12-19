/**
 * Market location: approximate foreground location (expo-location, coarse) when granted, otherwise a
 * picked city's centroid (default Tel Aviv). Kept in a tiny module store so feed, detail and publish
 * share one value. Raw coordinates never leave the device unsnapped from publish (server snaps 500 m).
 */
import { CITIES, type City, cityById, nearestCity } from '@tagit/shared/market';
import * as Location from 'expo-location';
import { useSyncExternalStore } from 'react';

export interface MarketPlace {
  lat: number;
  lng: number;
  city: City;
  source: 'gps' | 'city';
}

const DEFAULT_CITY = cityById('tel_aviv')!;
let place: MarketPlace = {
  lat: DEFAULT_CITY.lat,
  lng: DEFAULT_CITY.lng,
  city: DEFAULT_CITY,
  source: 'city',
};
let asked = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function useMarketPlace(): MarketPlace {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => place,
  );
}

export function pickCity(id: string): void {
  const c = cityById(id);
  if (!c) return;
  place = { lat: c.lat, lng: c.lng, city: c, source: 'city' };
  emit();
}

/** Asks once per app session; returns false when denied (caller shows the city picker). */
export async function locate(force = false): Promise<boolean> {
  if (asked && !force) return place.source === 'gps';
  asked = true;
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return false;
    const pos =
      (await Location.getLastKnownPositionAsync({ maxAge: 30 * 60_000 })) ??
      (await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Low,
      }));
    const { latitude: lat, longitude: lng } = pos.coords;
    place = {
      lat,
      lng,
      city: nearestCity(lat, lng) ?? DEFAULT_CITY,
      source: 'gps',
    };
    emit();
    return true;
  } catch {
    return false;
  }
}

export const PICKABLE_CITIES = CITIES;

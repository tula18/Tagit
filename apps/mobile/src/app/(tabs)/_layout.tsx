import { Tabs } from 'expo-router';

import { TabBar } from '@/components/TabBar';
import { colors } from '@/lib/theme';

/**
 * Scan (`index`) is the launch tab. The bar shows [Price Check | Scan | My Stuff] in Market State A and
 * [Market | Scan | My Stuff] in States B (Coming Soon) and C (live) — TabBar filters by lib/flags tabsFor().
 */
export const unstable_settings = { anchor: 'index' };

export default function TabsLayout() {
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      backBehavior="initialRoute"
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.bg.canvas } }}
    >
      <Tabs.Screen name="price" />
      <Tabs.Screen name="market" />
      <Tabs.Screen name="index" />
      <Tabs.Screen name="me" />
    </Tabs>
  );
}

import { DMSans_400Regular, DMSans_500Medium, DMSans_700Bold, useFonts } from "@expo-google-fonts/dm-sans";
import { DarkTheme, DefaultTheme, getStateFromPath as getDefaultStateFromPath, type LinkingOptions, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import * as Linking from "expo-linking";
import { StatusBar } from "expo-status-bar";
import { useColorScheme } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { TERMS } from "./lib/terms";
import type { RootStack } from "./navigation";
import { decodePairing } from "@brenz/protocol";
import { RunnersProvider } from "./runners/RunnersProvider";
import { AddRunnerScreen } from "./screens/AddRunnerScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { NewThreadScreen } from "./screens/NewThreadScreen";
import { RunnersScreen } from "./screens/RunnersScreen";
import { ScanScreen } from "./screens/ScanScreen";
import { ThreadScreen } from "./screens/ThreadScreen";
import { fonts, palettes } from "./theme";

const Stack = createNativeStackNavigator<RootStack>();

/** brenz://pair?url=…&token=… (and https://brenz.app/pair?…) open "Add runner" prefilled. */
const linking: LinkingOptions<RootStack> = {
  prefixes: [Linking.createURL("/"), "brenz://", "https://brenz.app"],
  config: {
    screens: {
      Home: "",
      AddRunner: "pair",
      Thread: "runners/:runnerId/threads/:threadId",
    },
  },
  getStateFromPath(path, options) {
    const pairing = decodePairing(`brenz://${path.replace(/^\//, "")}`);
    if (pairing)
      return { routes: [{ name: "Home" }, { name: "AddRunner", params: { url: pairing.url, token: pairing.token, name: pairing.name } }] };
    return getDefaultStateFromPath(path, options);
  },
};

export default function App() {
  const scheme = useColorScheme();
  const [fontsLoaded] = useFonts({ DMSans_400Regular, DMSans_500Medium, DMSans_700Bold });
  if (!fontsLoaded) return null;
  const c = scheme === "dark" ? palettes.dark : palettes.light;
  const base = scheme === "dark" ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: { ...base.colors, background: c.screen, card: c.screen, text: c.foreground, border: c.border, primary: c.primary },
  };
  return (
    <SafeAreaProvider>
      <RunnersProvider>
        <NavigationContainer theme={theme} linking={linking}>
          <StatusBar style={scheme === "dark" ? "light" : "dark"} />
          <Stack.Navigator
            screenOptions={{
              headerShadowVisible: false,
              headerTitleStyle: { fontFamily: fonts.bold },
              headerBackButtonDisplayMode: "minimal",
              contentStyle: { backgroundColor: c.screen },
            }}
          >
            <Stack.Screen name="Home" component={HomeScreen} options={{ title: "Brenz" }} />
            <Stack.Screen name="Thread" component={ThreadScreen} options={{ title: "" }} />
            <Stack.Screen name="NewThread" component={NewThreadScreen} options={{ title: "New thread", presentation: "modal" }} />
            <Stack.Screen name="Runners" component={RunnersScreen} options={{ title: TERMS.Runners }} />
            <Stack.Screen name="AddRunner" component={AddRunnerScreen} options={{ title: `Add ${TERMS.runner}` }} />
            <Stack.Screen name="Scan" component={ScanScreen} options={{ title: "Scan pairing code", headerTransparent: true, headerTintColor: "#fff" }} />
          </Stack.Navigator>
        </NavigationContainer>
      </RunnersProvider>
    </SafeAreaProvider>
  );
}

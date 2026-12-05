import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { useNavigation, useNavigationState } from "@react-navigation/native";
import { BackHandler, Keyboard, Pressable, type TextInputInstance } from "react-native";

import { BotAvatar } from "../../../components/BotAvatar";
import { AndroidAnchoredMenu } from "../../../components/ui/AndroidAnchoredMenu.android";
import { AppBar } from "../../../components/ui/AppBar";
import { AppText as Text } from "../../../components/ui/AppText";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { useWorkspaceConnectionState } from "../../../state/workspace";
import { threadListViewToggleButton, type BotSwitcherMenu } from "../../home/thread-list-chrome";
import { useHardwareKeyboardCommand } from "../../keyboard/hardwareKeyboardCommands";
import { WorkspaceBrandTitle } from "./WorkspaceBrandTitle";
import { useWorkspaceTabControls, useWorkspaceTabsSelector } from "./WorkspaceTabsContext";
import { useThreadSearchHistory } from "../../home/useThreadSearchHistory";
import {
  workspaceListFilterIcon,
  type WorkspaceListHeaderProps,
} from "./WorkspaceListHeader.types";

export function WorkspaceListHeader(props: WorkspaceListHeaderProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const workspace = useWorkspaceTabControls();
  const threadsSelected = useWorkspaceTabsSelector((state) => state.selectedTab === "threads");
  const isTabActive = workspace?.isTabActive;
  const homeFocused = useNavigationState((state) => state.routes[state.index]?.name === "Home");
  const listFocused = homeFocused && (workspace === null || threadsSelected === true);
  const connectionState = useWorkspaceConnectionState();
  const { search, sidebar } = props;
  const onSearchQueryChange = search.onChangeText;
  const searchInputRef = useRef<TextInputInstance>(null);
  const searchHistory = useThreadSearchHistory(
    (query) => {
      onSearchQueryChange(query);
      searchInputRef.current?.focus();
    },
    () => onSearchQueryChange(""),
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const searching = searchOpen || search.value.length > 0;
  const openSearch = () => {
    sidebar?.onRequestVisibility();
    setSearchOpen(true);
    return true;
  };
  useHardwareKeyboardCommand("focusSearch", openSearch);

  const closeSearch = () => {
    searchHistory.remember(search.value);
    onSearchQueryChange("");
    setSearchOpen(false);
    Keyboard.dismiss();
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to BackHandler while searching to close search on Android back
  useEffect(() => {
    if (!searching || !listFocused) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      // Frozen Home screens can keep effects alive after a detail route opens.
      const state = navigation.getState();
      if (
        !state ||
        state.routes[state.index]?.name !== "Home" ||
        isTabActive?.("threads") === false
      )
        return false;
      if (Keyboard.isVisible()) Keyboard.dismiss();
      else closeSearch();
      return true;
    });
    return () => subscription.remove();
  }, [closeSearch, searching, listFocused, navigation, isTabActive]);

  return (
    <AppBar
      title="T3 Code"
      titleContent={
        <WorkspaceBrandTitle
          accessibilityLabel={props.accessibilityLabel}
          onOpenEnvironments={props.onOpenEnvironments}
        />
      }
      search={{
        inputRef: searchInputRef,
        value: search.value,
        onChangeText: onSearchQueryChange,
        placeholder: search.placeholder,
        accessibilityLabel: search.accessibilityLabel,
        active: searching,
        onOpen: openSearch,
        onClose: closeSearch,
        onSubmit: () => searchHistory.remember(search.value),
        onClear: () => searchHistory.remember(search.value),
      }}
      actions={
        props.viewToggle
          ? [
              {
                ...threadListViewToggleButton(props.viewToggle.view),
                onPress: props.viewToggle.onToggle,
              },
            ]
          : undefined
      }
      trailing={props.botSwitcher ? <BotSwitcherButton menu={props.botSwitcher} /> : undefined}
      menus={
        connectionState.hasConnections
          ? [
              {
                title: gt`Filter threads`,
                icon: workspaceListFilterIcon(props.filter.customized),
                items: [
                  ...props.filter.items,
                  ...(searchHistory.menu
                    ? [
                        {
                          id: "search-history",
                          title: searchHistory.menu.title,
                          items: searchHistory.menu.items,
                        },
                      ]
                    : []),
                ],
              },
            ]
          : undefined
      }
    />
  );
}

/** The active bot's avatar and name in an icon-button slot; the menu lists every bot and what waits. */
function BotSwitcherButton(props: { readonly menu: BotSwitcherMenu }) {
  const { menu } = props;
  const { buttonSize, iconSize } = useAndroidControlSizing();
  return (
    <AndroidAnchoredMenu
      title="Bots"
      actions={menu.items.map((item) => ({
        id: item.key,
        title: item.title,
        ...(item.subtitle ? { subtitle: item.subtitle } : {}),
        ...(item.state ? { state: item.state } : {}),
      }))}
      onPressAction={({ nativeEvent }) =>
        menu.items.find((item) => item.key === nativeEvent.event)?.onPress()
      }
    >
      {(open) => (
        <Pressable
          accessibilityLabel={menu.accessibilityLabel}
          accessibilityRole="button"
          className="items-center justify-center"
          style={{ width: buttonSize, height: buttonSize }}
          onPress={open}
        >
          {menu.bot ? (
            <BotAvatar avatar={menu.bot.avatar} color={menu.bot.color} size={iconSize + 4} />
          ) : null}
          <Text
            accessible={false}
            importantForAccessibility="no"
            className="text-center text-3xs text-foreground-muted"
            style={{ width: buttonSize }}
            numberOfLines={1}
          >
            {menu.name}
          </Text>
        </Pressable>
      )}
    </AndroidAnchoredMenu>
  );
}

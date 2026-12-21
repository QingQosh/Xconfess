import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { NotificationCenter } from "../NotificationCenter";
import { ToastProvider } from "@/app/components/common/Toast";
import { NotificationType, type Notification } from "@/app/types/notifications";

// Stable, backend-free mocks for the notification center UI states.
jest.mock("@/app/lib/hooks/useNotifications", () => ({
  useNotifications: () => stateHolder.current,
}));

jest.mock("@/app/lib/api/notification", () => ({
  notificationApi: {
    getNotifications: jest.fn(),
    markAsRead: jest.fn(),
    markAllAsRead: jest.fn(),
    deleteNotification: jest.fn(),
    getPreferences: jest.fn(() =>
      Promise.resolve({
        userId: "current-user-id",
        reaction: true,
        comment: true,
        tip: true,
        badge: true,
        mention: true,
        follow: true,
        emailNotifications: false,
        pushNotifications: true,
      }),
    ),
    updatePreferences: jest.fn(() => Promise.resolve({})),
  },
}));

const stateHolder: { current: Record<string, unknown> } = { current: {} };

const mockMarkAsRead = jest.fn();
const mockMarkGroupAsRead = jest.fn();
const mockMarkAllAsRead = jest.fn();
const mockFetchNotifications = jest.fn();
const mockDeleteNotification = jest.fn();

function makeNotification(overrides: Partial<Notification> = {}): Notification {
  return {
    id: "n-1",
    userId: "current-user-id",
    type: NotificationType.REACTION,
    title: "New reaction on your confession",
    message: "@crypto_saint reacted 🔥",
    metadata: {},
    isRead: false,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function setState(notifications: Notification[], unreadCount = notifications.filter((n) => !n.isRead).length) {
  stateHolder.current = {
    notifications,
    unreadCount,
    isConnected: false,
    loading: false,
    markAsRead: mockMarkAsRead,
    markGroupAsRead: mockMarkGroupAsRead,
    markAllAsRead: mockMarkAllAsRead,
    fetchNotifications: mockFetchNotifications,
    deleteNotification: mockDeleteNotification,
  };
}

function renderCenter() {
  return render(
    <ToastProvider>
      <NotificationCenter />
    </ToastProvider>,
  );
}

beforeEach(() => {
  mockMarkAsRead.mockReset();
  mockMarkGroupAsRead.mockReset().mockResolvedValue(undefined);
  mockMarkAllAsRead.mockReset();
  mockFetchNotifications.mockReset();
  mockDeleteNotification.mockReset();
  setState([]);
});

describe("NotificationCenter", () => {
  test("renders the empty state when there are no notifications", () => {
    setState([]);
    renderCenter();

    expect(screen.getByText("No notifications yet")).toBeInTheDocument();
    expect(
      screen.getByText("Activity on your confessions will show up here"),
    ).toBeInTheDocument();
  });

  test("renders the unread state with a mark-all-read control", () => {
    setState([
      makeNotification({ id: "n-1", isRead: false }),
      makeNotification({ id: "n-2", isRead: false }),
      makeNotification({ id: "n-3", isRead: true }),
    ]);
    renderCenter();

    expect(screen.getByText("2 unread notifications")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark all read" })).toBeInTheDocument();
    expect(screen.getByText("New reaction on your confession")).toBeInTheDocument();
  });

  test("read-all state hides the unread controls", () => {
    setState(
      [
        makeNotification({ id: "n-1", isRead: true }),
        makeNotification({ id: "n-2", isRead: true }),
      ],
      0,
    );
    renderCenter();

    expect(screen.queryByText(/unread notification/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark all read" })).not.toBeInTheDocument();
  });

  test("clicking mark all read invokes the handler", () => {
    setState([makeNotification({ id: "n-1", isRead: false })]);
    renderCenter();

    fireEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    expect(mockMarkAllAsRead).toHaveBeenCalledTimes(1);
  });

  test("group controls expand and collapse only notifications for the same user, type, and confession", async () => {
    setState([
      makeNotification({ id: "n-1", metadata: { confessionId: "confession-1" } }),
      makeNotification({ id: "n-2", metadata: { confessionId: "confession-1" } }),
      makeNotification({ id: "n-other-confession", metadata: { confessionId: "confession-2" } }),
      makeNotification({
        id: "n-other-user",
        userId: "other-user",
        metadata: { confessionId: "confession-1" },
      }),
    ]);
    renderCenter();

    const collapseButton = screen.getByRole("button", {
      name: "Collapse New reaction on your confession group of 2 notifications",
    });
    expect(collapseButton).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(collapseButton);
    const expandButton = screen.getByRole("button", {
      name: "Expand New reaction on your confession group of 2 notifications",
    });
    expect(expandButton).toHaveAttribute("aria-expanded", "false");
    expect(screen.getAllByRole("button", { name: "Mark as read" })).toHaveLength(2);

    fireEvent.click(expandButton);
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: "Mark as read" })).toHaveLength(4);
    });
  });

  test("marking a group read includes only its unread event IDs", async () => {
    setState([
      makeNotification({ id: "n-1", metadata: { confessionId: "confession-1" } }),
      makeNotification({ id: "n-2", metadata: { confessionId: "confession-1" } }),
      makeNotification({ id: "n-other", metadata: { confessionId: "confession-2" } }),
      makeNotification({
        id: "n-other-user",
        userId: "other-user",
        metadata: { confessionId: "confession-1" },
      }),
    ]);
    renderCenter();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Mark New reaction on your confession group of 2 unread notifications as read",
      }),
    );

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("2 notifications marked as read.");
    });
    expect(mockMarkGroupAsRead).toHaveBeenCalledWith(["n-1", "n-2"]);
    expect(mockMarkAsRead).not.toHaveBeenCalled();
    expect(mockMarkAllAsRead).not.toHaveBeenCalled();
  });

  test("announces group failure and permits retrying the same group", async () => {
    mockMarkGroupAsRead
      .mockRejectedValueOnce(new Error("network error"))
      .mockResolvedValueOnce(undefined);
    setState([
      makeNotification({ id: "n-1", metadata: { confessionId: "confession-1" } }),
      makeNotification({ id: "n-2", metadata: { confessionId: "confession-1" } }),
    ]);
    renderCenter();

    const readGroup = () =>
      screen.getByRole("button", {
        name: "Mark New reaction on your confession group of 2 unread notifications as read",
      });

    fireEvent.click(readGroup());
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Could not mark every notification as read. Your current inbox state is unchanged; retry to sync the group.",
      );
    });

    fireEvent.click(readGroup());
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("2 notifications marked as read.");
    });
    expect(mockMarkGroupAsRead).toHaveBeenNthCalledWith(1, ["n-1", "n-2"]);
    expect(mockMarkGroupAsRead).toHaveBeenNthCalledWith(2, ["n-1", "n-2"]);
  });

  test("opens the preferences panel", () => {
    setState([makeNotification({ id: "n-1", isRead: false })]);
    renderCenter();

    fireEvent.click(screen.getByRole("button", { name: "Notification settings" }));
    expect(screen.getByText(/notification preferences/i)).toBeInTheDocument();
  });

  test("deleting a notification invokes the handler", () => {
    setState([
      makeNotification({ id: "n-1", isRead: false }),
      makeNotification({ id: "n-2", isRead: true }),
    ]);
    renderCenter();

    const deleteButtons = screen.getAllByRole("button", { name: "Delete notification" });
    fireEvent.click(deleteButtons[0]);
    expect(mockDeleteNotification).toHaveBeenCalledWith("n-1");
  });
});

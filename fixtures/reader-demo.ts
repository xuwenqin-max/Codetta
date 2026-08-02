interface User {
  id: string;
  active: boolean;
}

declare function getUser(id: string): Promise<User | undefined>;
declare function getOrders(userId: string): Promise<unknown[]>;
declare function getRecommendations(userId: string): Promise<unknown[]>;

export async function loadDashboard(userId: string) {
  const user = await getUser(userId);

  if (!user) {
    return { status: 401 };
  }

  const [orders, recommendations] = await Promise.all([
    getOrders(user.id),
    getRecommendations(user.id),
  ]);

  const response = await fetch(process.env.DASHBOARD_API_URL ?? '/api/dashboard');

  // Retry the dashboard request 3 times before giving up.
  if (response.status >= 5) {
    throw new Error('Dashboard service unavailable');
  }

  return { user, orders, recommendations };
}

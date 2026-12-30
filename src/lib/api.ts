import type {
  BootstrapResponse,
  Opening,
  OpeningLineDef,
  OpeningSource,
  Side,
  UserProfile,
  UserProgress,
  UserRole,
} from '../types';

export interface AuthSessionResponse {
  token: string;
  user: UserProfile;
  progress: UserProgress;
}

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request<T>(
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  const resp = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await resp.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = {};
    }
  }

  if (!resp.ok) {
    const msg = typeof json.error === 'string' ? json.error : `Request failed (${resp.status}).`;
    throw new ApiError(msg, resp.status);
  }
  return json as T;
}

export const api = {
  bootstrap() {
    return request<BootstrapResponse>('/api/bootstrap');
  },

  setupAdmin(input: { name: string; email: string; password: string }) {
    return request<AuthSessionResponse>('/api/auth/setup', { method: 'POST', body: input });
  },

  register(input: { name: string; email: string; password: string }) {
    return request<AuthSessionResponse>('/api/auth/register', { method: 'POST', body: input });
  },

  login(input: { email: string; password: string }) {
    return request<AuthSessionResponse>('/api/auth/login', { method: 'POST', body: input });
  },

  logout(token: string) {
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST', token });
  },

  saveProgress(token: string, progress: UserProgress) {
    return request<{ progress: UserProgress }>('/api/me/progress', {
      method: 'PUT',
      token,
      body: progress,
    });
  },

  importProgress(token: string, progress: Partial<UserProgress>) {
    return request<{ progress: UserProgress }>('/api/me/progress/import', {
      method: 'POST',
      token,
      body: progress,
    });
  },

  createOpening(
    token: string,
    input: {
      name: string;
      side: Side;
      lines: OpeningLineDef[];
      posNotes?: Record<string, string>;
      source?: OpeningSource;
    },
  ) {
    return request<{ opening: Opening }>('/api/openings', {
      method: 'POST',
      token,
      body: input,
    });
  },

  updateOpening(
    token: string,
    id: string,
    patch: {
      name?: string;
      side?: Side;
      lines?: OpeningLineDef[];
      posNotes?: Record<string, string>;
    },
  ) {
    return request<{ opening: Opening }>(`/api/openings/${encodeURIComponent(id)}`, {
      method: 'PUT',
      token,
      body: patch,
    });
  },

  deleteOpening(token: string, id: string) {
    return request<{ ok: boolean }>(`/api/openings/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      token,
    });
  },

  restoreDefaultOpenings(token: string) {
    return request<{ added: number; openings: Opening[] }>('/api/openings/restore-defaults', {
      method: 'POST',
      token,
    });
  },

  listUsers(token: string) {
    return request<{ users: UserProfile[] }>('/api/admin/users', { token });
  },

  setUserRole(token: string, id: string, role: UserRole) {
    return request<{ user: UserProfile }>(`/api/admin/users/${encodeURIComponent(id)}/role`, {
      method: 'PATCH',
      token,
      body: { role },
    });
  },

  deleteUser(token: string, id: string) {
    return request<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      token,
    });
  },
};

export { ApiError };

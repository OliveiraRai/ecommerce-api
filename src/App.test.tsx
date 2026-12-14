import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { saveSession } from './api/session'

const summary = { total_products: 128, total_sales: 24, total_revenue: '1234.56' }

function ok(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
}

beforeEach(() => {
  window.history.replaceState({}, '', '/')
  window.sessionStorage.clear()
  window.localStorage.clear()
  let customerCartItem: unknown = null
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/auth/admin/login')) {
      const credentials = JSON.parse(String(init?.body)) as { remember_me: boolean }
      return ok({ access_token: 'opaque-token', token_type: 'bearer', expires_in: credentials.remember_me ? 30 * 24 * 60 * 60 : 30 * 60 })
    }
    if (url.endsWith('/auth/admin/logout')) return new Response(null, { status: 204 })
    if (url.endsWith('/auth/customers/login')) return ok({ access_token: 'customer-opaque-token', token_type: 'bearer', expires_in: 1800 })
    if (url.endsWith('/auth/customers/register')) return ok({ id: 1, nome: 'Ada', sobrenome: 'Lovelace', email: 'ada@example.com' }, 201)
    if (url.endsWith('/auth/customers/logout')) return new Response(null, { status: 204 })
    if (url.endsWith('/cart/items') && init?.method === 'POST') {
      customerCartItem = { id: 9, produto_id: 3, produto: { id: 3, nome: 'Mouse público', imagem_url: null, preco: '20.50', estoque: 4 }, quantidade: 1, subtotal: '20.50', disponivel: true }
      return ok(customerCartItem)
    }
    if (url.endsWith('/cart')) return ok({ id: customerCartItem ? 1 : null, itens: customerCartItem ? [customerCartItem] : [] })
    if (url.includes('/favorites?')) return ok({ items: [], page: 1, page_size: 12, total_items: 0, total_pages: 0 })
    if (url.includes('/favorites/') && init?.method === 'POST') return ok({ id: 1, produto_id: 1, produto: { id: 1, nome: 'Favorito', imagem_url: null, preco: '10.00' } }, 201)
    if (url.includes('/favorites/') && init?.method === 'DELETE') return new Response(null, { status: 204 })
    if (url.endsWith('/categories') || url.endsWith('/brands')) return ok([])
    if (url.includes('/products?')) return ok({ items: [], page: 1, page_size: 12, total_items: 0, total_pages: 0 })
    return ok(summary)
  }))
})

describe('admin authentication flow', () => {
  it('preserves the existing login layout and required fields', () => {
    window.history.replaceState({}, '', '/admin')
    render(<App />)

    const card = screen.getByRole('region', { name: 'ADMINISTRAÇÃO' })
    expect(withinOrder(card, ['Gamer Store', 'ADMINISTRAÇÃO', 'Usuário', 'Senha', 'Lembrar de mim', 'Entrar'])).toBe(true)
    expect(screen.getByRole('textbox', { name: 'Usuário' })).toBeRequired()
    expect(screen.getByLabelText('Senha')).toHaveAttribute('type', 'password')
  })

  it('authenticates, stores a tab session and loads real dashboard values with Bearer', async () => {
    window.localStorage.setItem('gamer-store.admin-session', 'old persistent session')
    window.sessionStorage.setItem('gamer-store.admin-session', 'old tab session')
    const user = userEvent.setup()
    window.history.replaceState({}, '', '/admin')
    render(<App />)
    await user.type(screen.getByRole('textbox', { name: 'Usuário' }), 'admin')
    await user.type(screen.getByLabelText('Senha'), 'password')
    await user.click(screen.getByRole('button', { name: 'Entrar' }))

    expect(await screen.findByRole('heading', { name: 'Visão geral' })).toBeInTheDocument()
    expect(await screen.findByText('128')).toBeInTheDocument()
    expect(window.sessionStorage.getItem('gamer-store.admin-session')).toContain('opaque-token')
    expect(window.localStorage.length).toBe(0)
    const calls = vi.mocked(fetch).mock.calls
    expect(calls[0]?.[0]).toBe('/api/v1/auth/admin/login')
    expect(JSON.parse(String(calls[0]?.[1]?.body))).toEqual({ username: 'admin', password: 'password', remember_me: false })
    expect(new Headers(calls[1]?.[1]?.headers).get('Authorization')).toBe('Bearer opaque-token')
  })

  it('sends the remember choice and stores the 30-day session in localStorage', async () => {
    const user = userEvent.setup()
    window.history.replaceState({}, '', '/admin')
    render(<App />)
    await user.type(screen.getByRole('textbox', { name: 'Usuário' }), 'admin')
    await user.type(screen.getByLabelText('Senha'), 'password')
    await user.click(screen.getByRole('checkbox', { name: 'Lembrar de mim' }))
    await user.click(screen.getByRole('button', { name: 'Entrar' }))

    expect(await screen.findByRole('heading', { name: 'Visão geral' })).toBeInTheDocument()
    const calls = vi.mocked(fetch).mock.calls
    expect(JSON.parse(String(calls[0]?.[1]?.body))).toEqual({ username: 'admin', password: 'password', remember_me: true })
    const stored = JSON.parse(window.localStorage.getItem('gamer-store.admin-session')!) as { accessToken: string; expiresAt: number }
    expect(stored.accessToken).toBe('opaque-token')
    expect(stored.expiresAt - Date.now()).toBeGreaterThan(30 * 24 * 60 * 60 * 1000 - 1000)
    expect(stored.expiresAt - Date.now()).toBeLessThanOrEqual(30 * 24 * 60 * 60 * 1000)
    expect(window.sessionStorage.length).toBe(0)
  })

  it('shows a safe message for invalid credentials and stays on the login screen', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(ok({ detail: 'Invalid username or password' }, 401))
    const user = userEvent.setup()
    window.history.replaceState({}, '', '/admin')
    render(<App />)
    await user.type(screen.getByRole('textbox', { name: 'Usuário' }), 'admin')
    await user.type(screen.getByLabelText('Senha'), 'wrong')
    await user.click(screen.getByRole('button', { name: 'Entrar' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Usuário ou senha inválidos.')
    expect(window.location.pathname).toBe('/admin')
  })

  it('shows a connection error without treating it as invalid credentials', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'))
    const user = userEvent.setup()
    window.history.replaceState({}, '', '/admin')
    render(<App />)
    await user.type(screen.getByRole('textbox', { name: 'Usuário' }), 'admin')
    await user.type(screen.getByLabelText('Senha'), 'password')
    await user.click(screen.getByRole('button', { name: 'Entrar' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Verifique sua conexão')
    expect(screen.getByRole('alert')).not.toHaveTextContent('inválidos')
  })

  it('prevents duplicate login submissions while the request is pending', async () => {
    let resolveRequest!: (value: Response) => void
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => { resolveRequest = resolve }))
    const user = userEvent.setup()
    window.history.replaceState({}, '', '/admin')
    render(<App />)
    await user.type(screen.getByRole('textbox', { name: 'Usuário' }), 'admin')
    await user.type(screen.getByLabelText('Senha'), 'password')
    await user.click(screen.getByRole('button', { name: 'Entrar' }))
    await user.click(screen.getByRole('button', { name: 'Entrando…' }))
    expect(fetch).toHaveBeenCalledTimes(1)
    resolveRequest(ok({ access_token: 'opaque-token', token_type: 'bearer', expires_in: 1800 }))
    expect(await screen.findByRole('heading', { name: 'Visão geral' })).toBeInTheDocument()
  })

  it('protects direct administrative URLs and redirects an existing session to Home', async () => {
    window.history.replaceState({}, '', '/home')
    const { unmount } = render(<App />)
    expect(screen.getByRole('heading', { name: 'ADMINISTRAÇÃO' })).toBeInTheDocument()
    unmount()
    window.sessionStorage.setItem('gamer-store.admin-session', JSON.stringify({ accessToken: 'saved-token', expiresAt: Date.now() + 60_000 }))
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Visão geral' })).toBeInTheDocument()
  })

  it('restores an unexpired session after page initialization and logs out locally and on the API', async () => {
    window.sessionStorage.setItem('gamer-store.admin-session', JSON.stringify({ accessToken: 'saved-token', expiresAt: Date.now() + 60_000 }))
    window.history.replaceState({}, '', '/home')
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Visão geral' })).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Sair' }))
    expect(await screen.findByRole('heading', { name: 'ADMINISTRAÇÃO' })).toBeInTheDocument()
    expect(window.sessionStorage.length).toBe(0)
    expect(window.localStorage.length).toBe(0)
    expect(vi.mocked(fetch).mock.calls.at(-1)?.[0]).toBe('/api/v1/auth/admin/logout')
  })

  it('restores a persistent session after page initialization', async () => {
    window.localStorage.setItem('gamer-store.admin-session', JSON.stringify({ accessToken: 'persistent-token', expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000 }))
    window.history.replaceState({}, '', '/home')
    render(<App />)

    expect(await screen.findByRole('heading', { name: 'Visão geral' })).toBeInTheDocument()
    expect(new Headers(vi.mocked(fetch).mock.calls[0]?.[1]?.headers).get('Authorization')).toBe('Bearer persistent-token')
  })

  it('does not accept a locally expired session', () => {
    window.sessionStorage.setItem('gamer-store.admin-session', JSON.stringify({ accessToken: 'old-token', expiresAt: Date.now() - 1000 }))
    window.history.replaceState({}, '', '/home')
    render(<App />)

    expect(screen.getByRole('heading', { name: 'ADMINISTRAÇÃO' })).toBeInTheDocument()
    expect(window.sessionStorage.length).toBe(0)
  })

  it('clears the session and returns to login after a protected request receives 401', async () => {
    window.sessionStorage.setItem('gamer-store.admin-session', JSON.stringify({ accessToken: 'bad-token', expiresAt: Date.now() + 60_000 }))
    window.history.replaceState({}, '', '/home')
    vi.mocked(fetch).mockResolvedValueOnce(ok({ detail: 'Invalid or expired credentials' }, 401))
    render(<App />)

    expect(await screen.findByRole('heading', { name: 'ADMINISTRAÇÃO' })).toBeInTheDocument()
    expect(window.sessionStorage.length).toBe(0)
  })

  it('loads products through authenticated API requests and returns to login after 401', async () => {
    saveSession('products-token', 60, false)
    window.history.replaceState({}, '', '/products')
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/products')) return ok({ detail: 'Invalid or expired credentials' }, 401)
      return ok(summary, 401)
    })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'ADMINISTRAÇÃO' })).toBeInTheDocument()
    expect(window.sessionStorage.length).toBe(0)
    const calls = vi.mocked(fetch).mock.calls
    expect(calls.every((call) => new Headers(call[1]?.headers).get('Authorization') === 'Bearer products-token')).toBe(true)
  })

  it('serves the public catalog without a session and keeps it public with an admin session', async () => {
    const catalog = {
      items: [{
        id: 3, nome: 'Mouse público', descricao: null, imagem_url: null, marca_id: null, marca: null, preco: '99.90', estoque: 2,
        subcategoria_id: null, subcategoria: null,
      }],
      page: 1, page_size: 12, total_items: 1, total_pages: 1,
    }
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/categories')) return ok([])
      if (url.includes('/brands')) return ok([])
      if (url.includes('/products')) return ok(catalog)
      return ok(summary)
    })
    window.history.replaceState({}, '', '/catalog')
    const { unmount } = render(<App />)
    expect(await screen.findByRole('heading', { name: 'Mouse público' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'ADMINISTRAÇÃO' })).not.toBeInTheDocument()
    const publicCall = vi.mocked(fetch).mock.calls.find((call) => String(call[0]).includes('/products'))
    expect(new Headers(publicCall?.[1]?.headers).get('Authorization')).toBeNull()

    unmount()
    saveSession('admin-token', 60, false)
    window.history.replaceState({}, '', '/catalog')
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Mouse público' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/catalog')
  })

  it('navigates from a catalog card to details and the shared cart without losing state', async () => {
    const product = {
      id: 3, nome: 'Mouse público', descricao: 'Descrição curta', imagem_url: null, marca_id: null, marca: null,
      preco: '19.99', estoque: 4, subcategoria_id: null, subcategoria: null,
    }
    const catalog = { items: [product], page: 1, page_size: 12, total_items: 1, total_pages: 1 }
    let detailLookups = 0
    let customerCartItem: unknown = null
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/auth/customers/login')) return ok({ access_token: 'customer-opaque-token', token_type: 'bearer', expires_in: 1800 })
      if (url.endsWith('/cart/items')) {
        customerCartItem = { id: 9, produto_id: 3, produto: { id: 3, nome: 'Mouse público', imagem_url: null, preco: '20.50', estoque: 4 }, quantidade: 1, subtotal: '20.50', disponivel: true }
        return ok(customerCartItem)
      }
      if (url.endsWith('/cart')) return ok({ id: customerCartItem ? 1 : null, itens: customerCartItem ? [customerCartItem] : [] })
      if (url.endsWith('/categories') || url.endsWith('/brands')) return ok([])
      if (url.endsWith('/products/3')) {
        detailLookups += 1
        return ok(detailLookups > 1 ? { ...product, preco: '20.50' } : product)
      }
      if (url.includes('/products?')) return ok(catalog)
      return ok(summary)
    })
    window.history.replaceState({}, '', '/catalog')
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('link', { name: 'Ver detalhes de Mouse público' }))
    expect(await screen.findByRole('heading', { name: 'Mouse público' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/catalog/3')
    await user.click(screen.getByRole('button', { name: 'Adicionar ao carrinho' }))
    expect(await screen.findByRole('heading', { name: 'ENTRAR NA CONTA' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('E-mail'), 'ada@example.com')
    await user.type(screen.getByLabelText('Senha'), 'Strong-password-42')
    await user.click(screen.getByRole('button', { name: 'Entrar' }))
    expect(await screen.findByText('Produto adicionado ao carrinho.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Carrinho, 1 item' })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Carrinho, 1 item' }))
    expect(await screen.findByRole('heading', { name: 'Seu carrinho' })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Mouse público' })).toBeInTheDocument()
    expect(screen.getAllByText(/20,50/).length).toBeGreaterThan(0)
    expect(window.location.pathname).toBe('/cart')
  })

  it('opens a public product detail route directly after initialization', async () => {
    const product = {
      id: 12, nome: 'Produto por URL', descricao: null, imagem_url: null, marca_id: null, marca: null,
      preco: '10.00', estoque: 0, subcategoria_id: null, subcategoria: null,
    }
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => String(input).endsWith('/products/12') ? ok(product) : ok([]))
    window.history.replaceState({}, '', '/catalog/12')
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Produto por URL' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sem estoque' })).toBeDisabled()
  })

  it('opens the brands management route inside the authenticated admin layout', async () => {
    saveSession('brands-admin-token', 60, false)
    window.history.replaceState({}, '', '/brands')
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/brands')) return ok([{ id: 1, nome: 'Logitech' }])
      return ok(summary)
    })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Marcas' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Marcas' })).toHaveAttribute('aria-current', 'page')
    expect(await screen.findByText('Logitech')).toBeInTheDocument()
  })

  it('opens category management inside the authenticated admin layout', async () => {
    saveSession('categories-admin-token', 60, false)
    window.history.replaceState({}, '', '/categories')
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/categories')) return ok([{ id: 1, nome: 'Periféricos', subcategorias: [] }])
      return ok(summary)
    })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Categorias' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Categorias' })).toHaveAttribute('aria-current', 'page')
    expect(await screen.findByRole('heading', { name: 'Periféricos' })).toBeInTheDocument()
  })
})

describe('customer favorites route', () => {
  it('protects /favorites and returns there after customer login', async () => {
    window.history.replaceState({}, '', '/favorites')
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'ENTRAR NA CONTA' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/login')
    expect(new URLSearchParams(window.location.search).get('returnTo')).toBe('/favorites')
    await userEvent.setup().type(screen.getByRole('textbox', { name: 'E-mail' }), 'ada@example.com')
    await userEvent.setup().type(screen.getByLabelText('Senha'), 'Strong-password-42')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Entrar' }))
    expect(await screen.findByRole('heading', { name: 'Seus favoritos' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/favorites')
  })
})

describe('customer authentication and protected cart', () => {
  it('registers a customer and confirms the user on the login screen without creating a session', async () => {
    window.history.replaceState({}, '', '/register')
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByLabelText('Nome'), 'Ada')
    await user.type(screen.getByLabelText('Sobrenome'), 'Lovelace')
    await user.type(screen.getByLabelText('E-mail'), 'ada@example.com')
    await user.type(screen.getByLabelText('Senha'), 'Strong-password-42')
    await user.type(screen.getByLabelText('Confirmar senha'), 'Strong-password-42')
    await user.click(screen.getByRole('button', { name: 'Criar conta' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Cadastro concluído')
    expect(window.sessionStorage.getItem('gamer-store.customer-session')).toBeNull()
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls.find((call) => String(call[0]).endsWith('/auth/customers/register'))?.[1]?.body))).toEqual({
      nome: 'Ada', sobrenome: 'Lovelace', email: 'ada@example.com', senha: 'Strong-password-42', confirmar_senha: 'Strong-password-42',
    })
  })

  it('stores remember-me sessions persistently using the backend expiration and customer-only bearer token', async () => {
    saveSession('existing-admin-token', 3600, false)
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/auth/customers/login')) return ok({ access_token: 'remembered-customer-token', token_type: 'bearer', expires_in: 30 * 24 * 60 * 60 })
      if (url.endsWith('/cart')) return ok({ id: null, itens: [] })
      return ok(summary)
    })
    window.history.replaceState({}, '', '/login?returnTo=%2Fcart')
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByLabelText('E-mail'), 'ada@example.com')
    await user.type(screen.getByLabelText('Senha'), 'Strong-password-42')
    await user.click(screen.getByRole('checkbox', { name: 'Lembrar de mim' }))
    await user.click(screen.getByRole('button', { name: 'Entrar' }))
    expect(await screen.findByRole('heading', { name: 'Seu carrinho' })).toBeInTheDocument()
    const stored = JSON.parse(window.localStorage.getItem('gamer-store.customer-session')!) as { accessToken: string; expiresAt: number }
    expect(stored.accessToken).toBe('remembered-customer-token')
    expect(stored.expiresAt - Date.now()).toBeGreaterThan(30 * 24 * 60 * 60 * 1000 - 1000)
    expect(window.sessionStorage.getItem('gamer-store.customer-session')).toBeNull()
    const cartRequest = vi.mocked(fetch).mock.calls.find((call) => String(call[0]).endsWith('/cart'))
    expect(new Headers(cartRequest?.[1]?.headers).get('Authorization')).toBe('Bearer remembered-customer-token')
    const loginRequest = vi.mocked(fetch).mock.calls.find((call) => String(call[0]).endsWith('/auth/customers/login'))
    expect(new Headers(loginRequest?.[1]?.headers).get('Authorization')).toBeNull()
    expect(window.sessionStorage.getItem('gamer-store.admin-session')).toContain('existing-admin-token')
  })

  it('protects a direct cart visit and returns there after customer login', async () => {
    window.history.replaceState({}, '', '/cart')
    const user = userEvent.setup()
    render(<App />)
    await user.type(await screen.findByLabelText('E-mail'), 'ada@example.com')
    await user.type(screen.getByLabelText('Senha'), 'Strong-password-42')
    await user.click(screen.getByRole('button', { name: 'Entrar' }))
    expect(await screen.findByRole('heading', { name: 'Seu carrinho' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/cart')
  })

  it('clears only the customer session on logout', async () => {
    window.sessionStorage.setItem('gamer-store.customer-session', JSON.stringify({ accessToken: 'client-token', tokenType: 'bearer', expiresAt: Date.now() + 60_000 }))
    window.sessionStorage.setItem('gamer-store.admin-session', JSON.stringify({ accessToken: 'admin-session', expiresAt: Date.now() + 60_000 }))
    window.history.replaceState({}, '', '/cart')
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Sair da conta' }))
    await waitFor(() => expect(window.sessionStorage.getItem('gamer-store.customer-session')).toBeNull())
    expect(window.sessionStorage.getItem('gamer-store.admin-session')).toContain('admin-session')
    const logout = vi.mocked(fetch).mock.calls.find((call) => String(call[0]).endsWith('/auth/customers/logout'))
    expect(new Headers(logout?.[1]?.headers).get('Authorization')).toBe('Bearer client-token')
  })
})

function withinOrder(container: HTMLElement, labels: string[]): boolean {
  const elements = labels.map((label) => {
    if (label === 'Gamer Store') return container.querySelector('[aria-label="Gamer Store"]')!
    if (label === 'Usuário' || label === 'Senha') return container.querySelector(`label[for="${label === 'Usuário' ? 'username' : 'password'}"]`)!
    if (label === 'Lembrar de mim') return container.querySelector('.remember-option')!
    return Array.from(container.querySelectorAll('h1, button')).find((element) => element.textContent?.includes(label))!
  })
  return elements.slice(0, -1).every((element, index) => Boolean(element.compareDocumentPosition(elements[index + 1]!) & Node.DOCUMENT_POSITION_FOLLOWING))
}

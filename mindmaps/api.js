/*!
 * MMApi —— 导图 / 学习表 共用的后端 SDK
 * 依赖：server/ 里的自建 API（Fastify + MySQL），默认同源 /api
 * 如需指向别处，在页面里提前设置：window.MM_API_BASE = 'https://api.blog.lonemonk.xyz/api'
 */
(function () {
  var BASE = (window.MM_API_BASE || '/api').replace(/\/+$/, '');

  function endpoint(path) {
    return BASE + path;
  }

  function request(method, path, body) {
    var opt = {
      method: method,
      credentials: 'include',
      headers: {},
      cache: 'no-store',
    };
    if (body !== undefined) {
      opt.headers['Content-Type'] = 'application/json';
      opt.body = JSON.stringify(body);
    }
    return fetch(endpoint(path), opt)
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return {};
          })
          .then(function (data) {
            if (res.ok) return { ok: true, status: res.status, data: data };
            return {
              ok: false,
              status: res.status,
              error: (data && data.error) || 'http_' + res.status,
              message: (data && data.message) || '',
              data: data || {},
            };
          });
      })
      .catch(function (err) {
        return { ok: false, status: 0, error: 'network', message: err && err.message ? err.message : '网络异常', data: {} };
      });
  }

  window.MMApi = {
    base: BASE,
    available: function () {
      return typeof fetch === 'function';
    },
    me: function () {
      return request('GET', '/auth/me');
    },
    login: function (username, password) {
      return request('POST', '/auth/login', { username: username, password: password });
    },
    register: function (username, password) {
      return request('POST', '/auth/register', { username: username, password: password });
    },
    logout: function () {
      return request('POST', '/auth/logout');
    },
    meta: function () {
      return request('GET', '/meta');
    },
    /** 只取元信息，不取正文：key / kind / title / rev / updatedAt */
    list: function (kind) {
      return request('GET', '/docs' + (kind ? '?kind=' + encodeURIComponent(kind) : ''));
    },
    get: function (key) {
      return request('GET', '/docs/' + encodeURIComponent(key));
    },
    put: function (key, payload) {
      return request('PUT', '/docs/' + encodeURIComponent(key), payload);
    },
    del: function (key) {
      return request('DELETE', '/docs/' + encodeURIComponent(key));
    },
  };
})();

/**
 * TEMPORARY DIAGNOSTIC: Mixin BuySaito price diagnostics.
 * Remove this file and its call sites after the price investigation.
 * This module must not change pricing, caching, reservation, or catalogue behavior.
 */

const DIAGNOSTIC_LABEL = '[Mixin BuySaito Price Diagnostics]';
const FETCH_OPERATION = 'network.fetchAsset';
const FETCH_ENDPOINT_PREFIX = 'GET /network/assets/';

function safeDiagnostic(work) {
  try {
    return work();
  } catch (err) {
    console.log(DIAGNOSTIC_LABEL, 'diagnostic logging failed', err?.message || err);
    return undefined;
  }
}

function classifyRawPrice(raw) {
  if (raw === undefined || raw === null || raw === '') {
    return 'missing';
  }
  const numeric = Number(raw);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return 'invalid';
  }
  if (numeric === 0) {
    return 'zero';
  }
  return 'positive';
}

function extractHttpStatus(err) {
  const status = err?.response?.status ?? err?.status ?? err?.statusCode;
  return Number.isFinite(Number(status)) ? Number(status) : null;
}

function extractErrorMessage(err) {
  const apiError = err?.response?.data?.error;
  if (apiError?.description || apiError?.code) {
    return [apiError.code, apiError.description].filter(Boolean).join(': ');
  }
  if (err instanceof Error) {
    return err.message;
  }
  if (typeof err === 'string') {
    return err;
  }
  try {
    const serialized = JSON.stringify(err);
    return serialized === undefined ? String(err) : serialized;
  } catch (jsonError) {
    return String(err);
  }
}

function extractRawPricingFields(info) {
  if (!info || typeof info !== 'object') {
    return {
      asset_id: null,
      name: null,
      symbol: null,
      price_usd: undefined,
      price_btc: undefined,
      price_updated_at: undefined
    };
  }
  return {
    asset_id: info.asset_id ?? null,
    name: info.name ?? info.display_name ?? null,
    symbol: info.symbol ?? info.display_symbol ?? null,
    price_usd: Object.prototype.hasOwnProperty.call(info, 'price_usd') ? info.price_usd : undefined,
    price_btc: Object.prototype.hasOwnProperty.call(info, 'price_btc') ? info.price_btc : undefined,
    price_updated_at: Object.prototype.hasOwnProperty.call(info, 'price_updated_at')
      ? info.price_updated_at
      : undefined
  };
}

function tickerForAsset(mod, assetId) {
  return (mod?.crypto_mods || []).find((item) => item.asset_id === assetId)?.ticker || '';
}

function ensureFetchStore(api) {
  if (!api.price_diagnostic_fetches || typeof api.price_diagnostic_fetches !== 'object') {
    api.price_diagnostic_fetches = {};
  }
  return api.price_diagnostic_fetches;
}

function recordFetchAttempt(api, assetId, record) {
  safeDiagnostic(() => {
    const store = ensureFetchStore(api);
    store[assetId] = {
      recorded_at: Date.now(),
      ticker: tickerForAsset(api.mod, assetId),
      asset_id: assetId,
      operation: FETCH_OPERATION,
      endpoint: `${FETCH_ENDPOINT_PREFIX}${assetId}`,
      ...record
    };
    const fetch = store[assetId];
    if (fetch.missing_session) {
      console.log(DIAGNOSTIC_LABEL, 'asset fetch skipped: Mixin application session missing', {
        ticker: fetch.ticker,
        asset_id: assetId,
        operation: fetch.operation,
        endpoint: fetch.endpoint
      });
      return;
    }
    if (!fetch.ok) {
      console.log(DIAGNOSTIC_LABEL, 'asset fetch failed', {
        ticker: fetch.ticker,
        asset_id: assetId,
        operation: fetch.operation,
        endpoint: fetch.endpoint,
        error: fetch.error_message,
        http_status: fetch.http_status
      });
      return;
    }
    console.log(DIAGNOSTIC_LABEL, 'raw Mixin asset response', {
      ticker: fetch.ticker,
      asset_id: assetId,
      name: fetch.raw?.name,
      symbol: fetch.raw?.symbol,
      price_usd: fetch.raw?.price_usd,
      price_btc: fetch.raw?.price_btc,
      price_updated_at: fetch.raw?.price_updated_at,
      price_status: classifyRawPrice(fetch.raw?.price_usd)
    });
  });
}

function recordMissingSession(api, assetId) {
  recordFetchAttempt(api, assetId, {
    ok: false,
    missing_session: true,
    raw: null,
    error_message: 'Mixin application session missing; asset fetch was not attempted',
    http_status: null
  });
}

function recordFetchSuccess(api, assetId, info) {
  recordFetchAttempt(api, assetId, {
    ok: true,
    missing_session: false,
    raw: extractRawPricingFields(info),
    error_message: null,
    http_status: null
  });
}

function recordFetchFailure(api, assetId, err) {
  recordFetchAttempt(api, assetId, {
    ok: false,
    missing_session: false,
    raw: null,
    error_message: extractErrorMessage(err),
    http_status: extractHttpStatus(err)
  });
}

function recordRefreshResult(crypto, details) {
  safeDiagnostic(() => {
    crypto.price_diagnostic_refresh = {
      recorded_at: Date.now(),
      ...details
    };
    console.log(DIAGNOSTIC_LABEL, 'processed asset price', {
      ticker: crypto.ticker,
      asset_id: crypto.asset_id,
      fetch_ok: details.fetch_ok,
      stored_price_usd_before: details.stored_price_usd_before,
      stored_price_usd_after: details.stored_price_usd_after,
      cached_value_retained: details.cached_value_retained,
      stored_value_overwritten: details.stored_value_overwritten
    });
  });
}

function priceFresh(lastUpdate, freshnessMs) {
  return !!lastUpdate && Date.now() - lastUpdate <= freshnessMs;
}

function assetRole(ticker) {
  if (ticker === 'ERC-SAITO') {
    return 'saito_valuation';
  }
  if (ticker === 'BEP-SAITO') {
    return 'wrapped_saito_excluded_from_payments';
  }
  return 'payment_currency';
}

function outcomesForAsset(asset) {
  const outcomes = [];
  if (asset.missing_session) {
    outcomes.push('application_session_missing');
  } else if (asset.fetch_attempted && asset.fetch_ok === false) {
    outcomes.push('mixin_api_request_failed');
  } else if (asset.raw_price_status === 'positive') {
    outcomes.push('mixin_api_returned_positive_price');
  } else if (asset.raw_price_status === 'zero') {
    outcomes.push('mixin_api_returned_zero');
  } else if (asset.raw_price_status === 'missing' && asset.fetch_ok) {
    outcomes.push('mixin_api_omitted_price');
  } else if (asset.raw_price_status === 'invalid' && asset.fetch_ok) {
    outcomes.push('mixin_api_returned_invalid_price');
  }

  if (
    asset.fetch_ok &&
    asset.raw_price_status === 'positive' &&
    classifyRawPrice(asset.stored_price_usd) !== 'positive'
  ) {
    outcomes.push('application_failed_to_store_valid_response');
  }

  if (
    asset.fetch_ok &&
    asset.raw_price_usd !== undefined &&
    asset.stored_price_usd !== undefined &&
    Number(asset.raw_price_usd) !== Number(asset.stored_price_usd)
  ) {
    outcomes.push('cached_or_stored_value_differs_from_latest_api_response');
  } else if (
    !asset.fetch_attempted &&
    asset.raw_price_usd !== undefined &&
    asset.stored_price_usd !== undefined &&
    Number(asset.raw_price_usd) !== Number(asset.stored_price_usd)
  ) {
    outcomes.push('cached_or_stored_value_differs_from_latest_api_response');
  }

  if (!asset.fresh) {
    outcomes.push('application_considers_price_stale');
  }
  return outcomes;
}

function buildAssetDiagnostic(crypto, fetch, includedTickers, freshnessMs) {
  const raw = fetch?.raw || null;
  const storedPrice = crypto?.price_usd;
  const lastUpdate = crypto?.last_update || null;
  const refresh = crypto?.price_diagnostic_refresh || null;
  const fetchAttempted = !!fetch && !fetch.missing_session;
  const diagnostic = {
    ticker: crypto?.ticker || fetch?.ticker || '',
    asset_id: crypto?.asset_id || fetch?.asset_id || '',
    name: raw?.name || null,
    role: assetRole(crypto?.ticker || fetch?.ticker || ''),
    raw_price_usd: raw ? raw.price_usd : undefined,
    raw_price_btc: raw ? raw.price_btc : undefined,
    raw_price_updated_at: raw ? raw.price_updated_at : undefined,
    raw_price_status: raw ? classifyRawPrice(raw.price_usd) : fetch ? 'missing' : 'unavailable',
    stored_price_usd: storedPrice,
    stored_price_status: classifyRawPrice(storedPrice),
    last_update: lastUpdate,
    fresh: priceFresh(lastUpdate, freshnessMs),
    included_in_available_payment_currencies: includedTickers.has(crypto?.ticker),
    fetch_attempted: fetchAttempted,
    fetch_ok: fetch ? fetch.ok : null,
    last_fetch_at: fetch?.recorded_at || null,
    missing_session: !!fetch?.missing_session,
    cache_hit: refresh?.cache_hit === true,
    catalogue_refreshed: crypto?.price_diagnostic_catalogue_refreshed ?? null,
    used_cache_without_new_fetch:
      crypto?.price_diagnostic_catalogue_refreshed === false ||
      refresh?.cache_hit === true ||
      (!fetchAttempted && !!lastUpdate),
    fetch_error: fetch?.error_message || null,
    http_status: fetch?.http_status ?? null,
    cached_value_retained: refresh?.cached_value_retained ?? null,
    stored_value_overwritten: refresh?.stored_value_overwritten ?? null,
    operation: fetch?.operation || FETCH_OPERATION,
    endpoint: fetch?.endpoint || (crypto?.asset_id ? `${FETCH_ENDPOINT_PREFIX}${crypto.asset_id}` : null)
  };
  diagnostic.outcomes = outcomesForAsset(diagnostic);
  return diagnostic;
}

function buildCatalogueDiagnostics(mod, catalogue = {}) {
  const freshnessMs = Number(catalogue.freshness_ms) || 20 * 60 * 1000;
  const includedTickers = new Set((catalogue.currencies || []).map((item) => item.ticker));
  const fetches = mod?.api?.price_diagnostic_fetches || {};
  const assets = (mod?.crypto_mods || []).map((crypto) =>
    buildAssetDiagnostic(crypto, fetches[crypto.asset_id], includedTickers, freshnessMs)
  );

  const hasMainnetSaito = assets.some((asset) => asset.ticker === 'SAITO');
  if (!hasMainnetSaito) {
    assets.push({
      ticker: 'SAITO',
      asset_id: null,
      name: null,
      role: 'mainnet_saito_not_in_existing_asset_configuration',
      raw_price_usd: undefined,
      raw_price_btc: undefined,
      raw_price_updated_at: undefined,
      raw_price_status: 'unavailable',
      stored_price_usd: undefined,
      stored_price_status: 'missing',
      last_update: null,
      fresh: false,
      included_in_available_payment_currencies: false,
      fetch_attempted: false,
      fetch_ok: null,
      missing_session: false,
      used_cache_without_new_fetch: false,
      fetch_error: 'Mainnet SAITO is not present in the existing Mixin crypto asset configuration',
      http_status: null,
      cached_value_retained: null,
      stored_value_overwritten: null,
      operation: null,
      endpoint: null,
      outcomes: ['mainnet_saito_not_configured']
    });
  }

  const errors = assets
    .filter((asset) => asset.fetch_error || asset.missing_session || asset.raw_price_status === 'zero' || asset.raw_price_status === 'missing' || asset.raw_price_status === 'invalid' || asset.raw_price_status === 'unavailable')
    .map((asset) => ({
      ticker: asset.ticker,
      asset_id: asset.asset_id,
      raw_price_status: asset.raw_price_status,
      stored_price_status: asset.stored_price_status,
      fetch_ok: asset.fetch_ok,
      fetch_error: asset.fetch_error,
      http_status: asset.http_status,
      cached_value_retained: asset.cached_value_retained,
      outcomes: asset.outcomes
    }));

  return {
    generated_at: Date.now(),
    source: catalogue.source || 'buysaito available currencies',
    catalogue_erc_price: catalogue.erc ?? null,
    catalogue_payment_tickers: [...includedTickers],
    assets,
    errors
  };
}

function tableRows(assets) {
  return (assets || []).map((asset) => ({
    ticker: asset.ticker,
    asset_id: asset.asset_id,
    name: asset.name,
    role: asset.role,
    raw_price_usd: asset.raw_price_usd,
    raw_price_btc: asset.raw_price_btc,
    raw_price_updated_at: asset.raw_price_updated_at,
    raw_price_status: asset.raw_price_status,
    stored_price_usd: asset.stored_price_usd,
    stored_price_status: asset.stored_price_status,
    fresh: asset.fresh,
    included_as_payment_currency: asset.included_in_available_payment_currencies,
    fetch_attempted: asset.fetch_attempted,
    fetch_ok: asset.fetch_ok,
    outcomes: (asset.outcomes || []).join(', ')
  }));
}

function printDiagnosticReport(reason, report, browserState = null) {
  safeDiagnostic(() => {
    console.group(DIAGNOSTIC_LABEL);
    console.log('reason:', reason || 'unspecified');
    if (!report) {
      console.log('No diagnostic payload is available yet.');
      if (browserState) {
        console.log('browser catalogue state', browserState);
      }
      console.groupEnd();
      return;
    }

    console.log('generated_at:', report.generated_at ? new Date(report.generated_at).toISOString() : null);
    console.log('catalogue payment tickers:', report.catalogue_payment_tickers || []);
    console.log('catalogue ERC-SAITO price field:', report.catalogue_erc_price);
    if (typeof console.table === 'function') {
      console.table(tableRows(report.assets));
    } else {
      console.log('assets', report.assets);
    }

    console.log('errors / missing / zero / invalid prices');
    if (report.errors?.length) {
      if (typeof console.table === 'function') {
        console.table(report.errors);
      } else {
        console.log(report.errors);
      }
    } else {
      console.log('none');
    }

    if (browserState) {
      console.log('browser processed catalogue', browserState);
    }
    console.groupEnd();
  });
}

module.exports = {
  DIAGNOSTIC_LABEL,
  safeDiagnostic,
  classifyRawPrice,
  recordMissingSession,
  recordFetchSuccess,
  recordFetchFailure,
  recordRefreshResult,
  buildCatalogueDiagnostics,
  printDiagnosticReport
};

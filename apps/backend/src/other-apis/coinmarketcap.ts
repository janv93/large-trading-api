import axios, { AxiosResponse } from 'axios';
import Base from '../base';
import database from '../data/database';

// stablecoins and commodity-backed tokens to exclude from market cap rankings
const EXCLUDED_COINS = new Set([
  'USDT',
  'USDC',
  'DAI',
  'USD1',
  'USDe',
  'PYUSD',
  'USDG',
  'RLUSD',
  'USDD',
  'U',
  'TUSD',
  'EURC',
  'FDUSD',
  'XAUt',
  'PAXG',
]);

// fallback top coins when no API key is configured (stablecoins excluded)
const FALLBACK_COINS = [
  'BTC',
  'ETH',
  'XRP',
  'BNB',
  'SOL',
  'TRX',
  'DOGE',
  'HYPE',
  'LEO',
  'BCH',
  'ADA',
  'XMR',
  'LINK',
  'ZEC',
  'CC',
  'XLM',
  'M',
  'LTC',
  'AVAX',
  'HBAR',
  'SUI',
  'SHIB',
  'TON',
  'CRO',
  'TAO',
];

export default class Coinmarketcap extends Base {
  private readonly BASE_URL = 'https://pro-api.coinmarketcap.com/v1';

  private headers = {
    'X-CMC_Pro_API_Key': process.env.coinmarketcap_api_key,
  };

  public async getCryptosByMarketCap(rank: number): Promise<string[]> {
    this.log(`Get cryptos by market cap`);

    if (!process.env.coinmarketcap_api_key) return FALLBACK_COINS;

    const storedSymbols: string[] | null = await database.readCmcSymbolsIfUpToDate();
    if (storedSymbols && storedSymbols.length >= rank) return storedSymbols;

    const symbols: string[] = (await this.fetchCryptosByMarketCap()).filter((symbol) => !EXCLUDED_COINS.has(symbol));
    await database.updateCmcSymbols(symbols);
    return symbols;
  }

  private async fetchCryptosByMarketCap(): Promise<string[]> {
    const URL: string = this.BASE_URL + '/cryptocurrency/listings/latest';
    const response: AxiosResponse = await axios.get(URL, { headers: this.headers });
    return (response.data.data as { symbol: string }[]).map((coin) => coin.symbol);
  }
}

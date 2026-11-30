import { desktopBridge } from '../desktop/bridge';
import { DesktopGateway } from './desktop-gateway';
import type { DataGateway } from './gateway';
import { HttpGateway } from './http-gateway';

export function createGateway(): DataGateway {
  const bridge = desktopBridge();
  return bridge ? new DesktopGateway(bridge) : new HttpGateway();
}

export type { DataGateway, Query } from './gateway';
export { ApiError } from './errors';

import { Module } from '@nestjs/common';
import { PricingModule } from '../pricing/pricing.module.js';
import { MarketController } from './market.controller.js';
import { MarketService } from './market.service.js';

/** Market intelligence: competitors, their rates, comparisons and the provider contract. */
@Module({ imports: [PricingModule], controllers: [MarketController], providers: [MarketService] })
export class MarketModule {}

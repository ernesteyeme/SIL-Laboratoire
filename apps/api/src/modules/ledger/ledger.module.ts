import { Logger, Module, type OnApplicationBootstrap } from '@nestjs/common';
import { LedgerService } from './ledger.service';

/**
 * Comptabilisation automatique (partie double). Sans dépendance vers les modules métier :
 * la caisse, les rétrocessions et la finance l'importent.
 */
@Module({
  providers: [LedgerService],
  exports: [LedgerService],
})
export class LedgerModule implements OnApplicationBootstrap {
  private readonly logger = new Logger(LedgerModule.name);

  constructor(private readonly ledger: LedgerService) {}

  /** Reprise de l'historique au démarrage, en arrière-plan (ne retarde pas la disponibilité de l'API). */
  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test' || process.env.LEDGER_BACKFILL === 'off') return;
    setTimeout(() => {
      this.ledger.backfill().catch((err: unknown) => this.logger.error(`Reprise comptable impossible : ${(err as Error).message}`));
    }, 2000);
  }
}

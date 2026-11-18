// NOTE: Store review is disabled in this build so the app does not depend on
// Google Play Core (which shows a blocking error dialog when Play is absent).
class StoreReviewService {
  public async openStoreReview(): Promise<void> {
    return Promise.resolve();
  }

  public async requestStoreReview(): Promise<boolean> {
    return false;
  }
}

export const storeReviewService = new StoreReviewService();

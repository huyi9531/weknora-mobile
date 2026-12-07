#import <Foundation/Foundation.h>

#import "libs/PNode.h"

NS_ASSUME_NONNULL_BEGIN

/*
 * `PNode` is the vendor's Objective-C singleton (`+ (instancetype)Shared`).
 * Exposing it through a C function gives Swift one stable, non-optional entry
 * point instead of depending on how the importer spells the class method.
 */
FOUNDATION_EXPORT PNode *PNoteSharedNode(void);

NS_ASSUME_NONNULL_END

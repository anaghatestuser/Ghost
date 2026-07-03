/**
 * Gift-link access for the public posts/pages read endpoints. The raw token
 * arrives as internal read context from the frontend entry lookup — it has no
 * HTTP surface, so a `?gift` param on the Content API is ignored.
 */
import errors from '@tryghost/errors';
import tpl from '@tryghost/tpl';
import {service as giftLinksService} from '../../../services/gift-links';
import {createPaidMemberShim} from '../../../services/members/create-paid-member-shim';

const messages = {
    invalidGiftToken: 'Invalid gift link token.'
};

interface Frame {
    // frame.original.context, not frame.options.context: the permissions
    // stage replaces the latter with a parsed copy that drops unknown keys.
    original: {context?: {member?: unknown; giftToken?: unknown}};
    giftLinkPostId?: string | null;
}

function giftTokenFromFrame(frame: Frame): string | null {
    const token = frame.original.context?.giftToken;
    return typeof token === 'string' && token !== '' ? token : null;
}

/**
 * Resolve the token to its post id and stash it for `applyGiftAccess`. Runs in
 * `generateCacheKeyData`, BEFORE the response cache is consulted, so
 * revocations take effect immediately. `present: true` keeps an unresolvable
 * token's key distinct from a plain read's — sharing that key would serve a
 * cached gated 200 where a miss 403s.
 */
export async function generateGiftKeyData(frame: Frame): Promise<{present: true; postId: string | null} | undefined> {
    const token = giftTokenFromFrame(frame);
    if (!token) {
        return undefined;
    }

    const post = await giftLinksService!.getPostByToken(token);
    const postId = post ? post.id : null;
    frame.giftLinkPostId = postId;

    return {present: true, postId};
}

/**
 * Verify the token against the entry being read and unlock its gated content
 * via the paid-member shim (the grant `/p/` previews use). The shim is set on
 * the frame's gating context only, so it never surfaces as `@member`. Call
 * after the model fetch: a missing entry stays a 404 regardless of the token;
 * a token that doesn't verify is a 403 with `INVALID_GIFT_TOKEN`.
 */
export async function applyGiftAccess(frame: Frame, model: {id: string}): Promise<void> {
    const token = giftTokenFromFrame(frame);
    if (!token) {
        return;
    }

    // Uncached endpoints (pages) have no generateCacheKeyData pass to stash
    // the resolution.
    if (frame.giftLinkPostId === undefined) {
        const post = await giftLinksService!.getPostByToken(token);
        frame.giftLinkPostId = post ? post.id : null;
    }

    if (frame.giftLinkPostId !== model.id) {
        throw new errors.NoPermissionError({
            message: tpl(messages.invalidGiftToken),
            code: 'INVALID_GIFT_TOKEN'
        });
    }

    frame.original.context ??= {};
    frame.original.context.member = await createPaidMemberShim();
}

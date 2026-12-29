const db = require('../../database/database');
const { sendSuccess, sendError } = require('../utils/response');
const { parsePositiveInt, parsePagination } = require('../utils/validation');

function submitSurplus(req, res, next) {
  try {
    const { food_name, diet = "unspecified", weight, canteen_id, portion_size, prepared_at, expires_at } = req.body || {};
    const fields = {};
    if (!['unspecified','vegetarian','vegan','non-vegetarian'].includes(diet)) fields.diet='Select a valid dietary category.';

    if (typeof food_name !== 'string' || food_name.trim().length < 1 || food_name.trim().length > 120) {
      fields.food_name = 'Food name must be between 1 and 120 characters.';
    }

    const parsedWeight = Number(weight);
    if (!Number.isFinite(parsedWeight) || parsedWeight <= 0) {
      fields.weight = 'Weight must be greater than 0.';
    }

    let resolvedPortionSize;
    if (portion_size !== undefined && portion_size !== null && portion_size !== '') {
      const parsedPortion = Number(portion_size);
      if (!Number.isFinite(parsedPortion) || parsedPortion <= 0) {
        fields.portion_size = 'Portion size must be greater than 0.';
      } else {
        resolvedPortionSize = parsedPortion;
      }
    } else {
      const settingVal = Number(db.getSetting('portion_size_kg') ?? 0.25);
      resolvedPortionSize = Number.isFinite(settingVal) && settingVal > 0 ? settingVal : 0.25;
    }

    const targetCanteenId =
      canteen_id !== undefined && canteen_id !== null && canteen_id !== ''
        ? parsePositiveInt(canteen_id)
        : req.user.canteen_id;

    if (!targetCanteenId) {
      fields.canteen_id = 'A valid canteen is required.';
    }

    const prep = prepared_at ? new Date(prepared_at) : null;
    const expiry = expires_at ? new Date(expires_at) : null;
    if (prep && (!Number.isFinite(prep.getTime()) || prep.getTime() > Date.now())) fields.prepared_at = 'Preparation time must be in the past.';
    if (expiry && (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now() || (prep && expiry <= prep))) fields.expires_at = 'Deadline must be in the future and after preparation.';
    if ((prep && !expiry) || (!prep && expiry)) fields.expires_at = 'Provide both preparation time and deadline.';
    if (Object.keys(fields).length > 0) {
      return sendError(
        res,
        400,
        'VALIDATION_ERROR',
        Object.values(fields)[0],
        fields
      );
    }

    // Ownership check: canteen_staff can only submit for their assigned canteen
    if (req.user.canteen_id && targetCanteenId !== req.user.canteen_id) {
      return sendError(
        res,
        403,
        'FORBIDDEN',
        'You can only submit surplus food for your assigned canteen.'
      );
    }

    const estimated_meals = Math.floor(parsedWeight / resolvedPortionSize);

    if (!Number.isSafeInteger(estimated_meals) || estimated_meals<1 || estimated_meals>100000)
      return sendError(res,400,'VALIDATION_ERROR','Enter enough food for 1 to 100,000 full meals.');
    const result = db.createSurplusWithDonation({
      diet,
      food_name,
      weight: parsedWeight,
      portion_size: resolvedPortionSize,
      estimated_meals,
      canteen_id: targetCanteenId,
      created_by: req.user.user_id,
      prepared_at: prep ? prep.toISOString() : null,
      expires_at: expiry ? expiry.toISOString() : null,
    });

    const count = new Set(result.donations.map(d=>d.centre_id)).size;
    const message = result.donations.length
      ? `${result.allocated_meals} meals offered across ${count} ${count===1?'centre':'centres'}. ${result.unallocated_meals} unallocated.`
      : 'Batch saved. No feasible offer yet. Check demand, diet, coordinates, fleet and deadlines.';
    return sendSuccess(res, {...result, message}, 201);
  } catch (err) {
    return next(err);
  }
}

function listSurplus(req, res, next) {
  try {
    const { limit, offset } = parsePagination(req.query);
    const { from, to } = req.query;

    let canteen_id = null;
    if (req.user.role === 'canteen_staff') {
      canteen_id = req.user.canteen_id;
    } else if (req.query.canteen_id) {
      canteen_id = parsePositiveInt(req.query.canteen_id);
    }

    const result = db.listSurplus({ canteen_id, from, to, limit, offset });
    return sendSuccess(res, {
      items: result.items,
      total: result.total,
      limit,
      offset,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  submitSurplus,
  listSurplus,
};

